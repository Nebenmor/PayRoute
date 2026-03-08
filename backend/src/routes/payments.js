const express = require("express");
const { v4: uuidv4 } = require("uuid");
const router = express.Router();

const db = require("../db");
const { createQuote, consumeQuote } = require("../services/fxService");
const { crossCurrencyTransfer } = require("../services/ledgerService");
const { submitPayment } = require("../services/providerService");
const { checkIdempotencyKey } = require("../middleware/idempotency");

// ── Helpers ──────────────────────────────────────────────────

function generateReference() {
  const date = new Date().toISOString().slice(0, 10).replace(/-/g, "");
  const rand = Math.random().toString(36).substring(2, 7).toUpperCase();
  return `TXN-${date}-${rand}`;
}

function formatTransaction(txn, history = [], entries = []) {
  return {
    id: txn.id,
    reference: txn.reference,
    sender_account_id: txn.sender_account_id,
    recipient: {
      name: txn.recipient_name,
      account_no: txn.recipient_account_no,
      country: txn.recipient_country,
      account_id: txn.recipient_account_id,
    },
    amount: {
      source: txn.source_amount,
      dest: txn.dest_amount,
      source_currency: txn.source_currency,
      dest_currency: txn.dest_currency,
      fx_rate: txn.fx_rate,
    },
    status: txn.status,
    provider_reference: txn.provider_reference,
    timeline: history,
    ledger_entries: entries,
    created_at: txn.created_at,
    updated_at: txn.updated_at,
    completed_at: txn.completed_at,
    failed_at: txn.failed_at,
  };
}

// ── POST /payments ────────────────────────────────────────────
router.post("/", async (req, res) => {
  const idempotencyKey = req.headers["idempotency-key"];

  // 1. Return cached response if key was already used
  if (idempotencyKey) {
    const cached = await checkIdempotencyKey(idempotencyKey);
    if (cached) {
      return res.status(cached.response_status).json(cached.response_body);
    }
  }

  const {
    sender_account_id,
    recipient_name,
    recipient_account_no,
    recipient_country,
    recipient_account_id, // optional — if recipient is in our system
    source_currency,
    dest_currency,
    source_amount, // minor units
  } = req.body;

  // 2. Basic validation
  if (
    !sender_account_id ||
    !recipient_name ||
    !recipient_account_no ||
    !recipient_country ||
    !source_currency ||
    !dest_currency ||
    !source_amount
  ) {
    return res.status(400).json({ error: "Missing required fields" });
  }
  if (source_currency === dest_currency) {
    return res
      .status(400)
      .json({ error: "Source and destination currencies must differ" });
  }
  if (!Number.isInteger(source_amount) || source_amount <= 0) {
    return res.status(400).json({
      error: "source_amount must be a positive integer (minor units)",
    });
  }

  try {
    // 3. Get FX quote (outside the DB transaction — it's a read + insert)
    const quote = await createQuote(
      source_currency,
      dest_currency,
      source_amount,
    );

    // 4. Everything from here is atomic
    const txn = await db.withTransaction(async (client) => {
      // 5. Verify sender account exists and is active
      const { rows: acctRows } = await client.query(
        `SELECT id FROM accounts WHERE id = $1 AND is_active = TRUE`,
        [sender_account_id],
      );
      if (!acctRows[0])
        throw { status: 404, message: "Sender account not found" };

      // 6. Check sufficient balance — uses SELECT FOR UPDATE to prevent double-spend
      const { rows: balRows } = await client.query(
        `SELECT balance FROM account_balances
          WHERE account_id = $1 AND currency_code = $2
          FOR UPDATE`,
        [sender_account_id, source_currency],
      );
      if (!balRows[0])
        throw {
          status: 400,
          message: `No ${source_currency} balance for sender`,
        };
      if (balRows[0].balance < source_amount) {
        throw { status: 422, message: "Insufficient funds" };
      }

      // 7. Consume the FX quote (marks it used, prevents reuse)
      const lockedQuote = await consumeQuote(client, quote.id);

      // 8. Pre-insert idempotency key BEFORE transaction row (satisfies FK constraint)
      if (idempotencyKey) {
        await client.query(
          `INSERT INTO idempotency_keys (key, response_status, response_body)
     VALUES ($1, 201, '{}'::jsonb) ON CONFLICT (key) DO NOTHING`,
          [idempotencyKey],
        );
      }

      // 8b. Create the transaction row
      const reference = generateReference();
      const { rows: txnRows } = await client.query(
        `INSERT INTO transactions (
           reference, sender_account_id, recipient_name, recipient_account_no,
           recipient_country, recipient_account_id, source_currency, dest_currency,
           source_amount, dest_amount, fx_rate, status, idempotency_key
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
         RETURNING *`,
        [
          reference,
          sender_account_id,
          recipient_name,
          recipient_account_no,
          recipient_country,
          recipient_account_id || null,
          source_currency,
          dest_currency,
          source_amount,
          quote.dest_amount,
          quote.rate,
          "initiated",
          idempotencyKey || null,
        ],
      );
      const newTxn = txnRows[0];

      // 9. Record initial status history
      await client.query(
        `INSERT INTO transaction_status_history (transaction_id, from_status, to_status, reason)
         VALUES ($1, NULL, 'initiated', 'Payment initiated')`,
        [newTxn.id],
      );

      // 10. Debit sender immediately (double-entry)
      // recipient_account_id must exist in our system for automated credit on webhook
      const effectiveRecipientId =
        recipient_account_id || "00000000-0000-0000-0000-000000000001";
      await crossCurrencyTransfer(client, {
        transactionId: newTxn.id,
        senderAccountId: sender_account_id,
        recipientAccountId: effectiveRecipientId,
        sourceCurrency: source_currency,
        destCurrency: dest_currency,
        sourceAmount: source_amount,
        destAmount: lockedQuote.dest_amount,
      });

      // 11. Move to 'processing'
      await client.query(
        `UPDATE transactions SET status = 'processing', updated_at = NOW() WHERE id = $1`,
        [newTxn.id],
      );
      await client.query(
        `INSERT INTO transaction_status_history (transaction_id, from_status, to_status, reason)
         VALUES ($1, 'initiated', 'processing', 'Funds debited, submitting to provider')`,
        [newTxn.id],
      );

      return newTxn;
    });

    // 12. Submit to provider AFTER the DB transaction commits
    //     If this fails, the transaction stays in 'processing' for reconciliation.
    let providerReference = null;
    try {
      const result = await submitPayment({
        transactionId: txn.id,
        reference: txn.reference,
        amount: txn.dest_amount,
        currency: txn.dest_currency,
        recipientName: txn.recipient_name,
        recipientAccountNo: txn.recipient_account_no,
        recipientCountry: txn.recipient_country,
      });
      providerReference = result.providerReference;
      console.log(
        `[payments] Got provider ref: ${providerReference} for txn ${txn.id}`,
      );

      const updateRes = await db.query(
        `UPDATE transactions
            SET provider_reference = $1, updated_at = NOW()
          WHERE id = $2`,
        [providerReference, txn.id],
      );
      console.log(
        `[payments] Updated provider_reference: ${JSON.stringify(updateRes)}`,
      );
    } catch (provErr) {
      console.error("[payments] Provider submission failed:", provErr);
      // Don't fail the API call — transaction stays processing, ops team can retry
    }

    // 13. Fetch final state to return
    const { rows: final } = await db.query(
      "SELECT * FROM transactions WHERE id = $1",
      [txn.id],
    );
    const { rows: history } = await db.query(
      "SELECT * FROM transaction_status_history WHERE transaction_id = $1 ORDER BY created_at",
      [txn.id],
    );

    const responseBody = formatTransaction(final[0], history);
    const responseStatus = 201;

    // 14. Store idempotency response
    if (idempotencyKey) {
      await db.query(
        `UPDATE idempotency_keys SET response_status = 201, response_body = $1 WHERE key = $2`,
        [JSON.stringify(responseBody), idempotencyKey],
      );
    }

    return res.status(responseStatus).json(responseBody);
  } catch (err) {
    if (err.status) return res.status(err.status).json({ error: err.message });
    console.error("[POST /payments]", err);
    return res.status(500).json({ error: "Internal server error" });
  }
});

// ── GET /payments/:id ─────────────────────────────────────────
router.get("/:id", async (req, res) => {
  try {
    const { rows: txn } = await db.query(
      `SELECT t.*, 
              a.owner_name AS sender_name
         FROM transactions t
         JOIN accounts a ON a.id = t.sender_account_id
        WHERE t.id = $1`,
      [req.params.id],
    );
    if (!txn[0])
      return res.status(404).json({ error: "Transaction not found" });

    const { rows: history } = await db.query(
      `SELECT * FROM transaction_status_history
        WHERE transaction_id = $1 ORDER BY created_at ASC`,
      [req.params.id],
    );

    const { rows: entries } = await db.query(
      `SELECT le.*, a.owner_name
         FROM ledger_entries le
         JOIN accounts a ON a.id = le.account_id
        WHERE le.transaction_id = $1
        ORDER BY le.created_at ASC`,
      [req.params.id],
    );

    return res.json(formatTransaction(txn[0], history, entries));
  } catch (err) {
    console.error("[GET /payments/:id]", err);
    return res.status(500).json({ error: "Internal server error" });
  }
});

// ── GET /payments ─────────────────────────────────────────────
router.get("/", async (req, res) => {
  try {
    const page = Math.max(1, parseInt(req.query.page || "1"));
    const pageSize = Math.min(
      50,
      Math.max(1, parseInt(req.query.limit || "20")),
    );
    const offset = (page - 1) * pageSize;

    const conditions = [];
    const params = [];

    if (req.query.status) {
      params.push(req.query.status);
      conditions.push(`t.status = $${params.length}`);
    }
    if (req.query.from) {
      params.push(req.query.from);
      conditions.push(`t.created_at >= $${params.length}`);
    }
    if (req.query.to) {
      params.push(req.query.to);
      conditions.push(`t.created_at <= $${params.length}`);
    }

    const where = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";

    params.push(pageSize, offset);
    const { rows: transactions } = await db.query(
      `SELECT t.*, a.owner_name AS sender_name
         FROM transactions t
         JOIN accounts a ON a.id = t.sender_account_id
         ${where}
        ORDER BY t.created_at DESC
        LIMIT $${params.length - 1} OFFSET $${params.length}`,
      params,
    );

    // Total count for pagination (re-use same conditions, minus limit/offset)
    const countParams = params.slice(0, -2);
    const { rows: countRows } = await db.query(
      `SELECT COUNT(*) FROM transactions t ${where}`,
      countParams,
    );

    return res.json({
      data: transactions.map((t) => formatTransaction(t)),
      pagination: {
        page,
        page_size: pageSize,
        total: parseInt(countRows[0].count),
        pages: Math.ceil(countRows[0].count / pageSize),
      },
    });
  } catch (err) {
    console.error("[GET /payments]", err);
    return res.status(500).json({ error: "Internal server error" });
  }
});

// ── GET /accounts — for populating the payment form dropdown ──
router.get("/meta/accounts", async (_req, res) => {
  try {
    const { rows } = await db.query(
      `SELECT a.id, a.owner_name, a.owner_email,
              json_agg(json_build_object(
                'currency', ab.currency_code,
                'balance',  ab.balance
              )) AS balances
         FROM accounts a
         JOIN account_balances ab ON ab.account_id = a.id
        WHERE a.account_type = 'business' AND a.is_active = TRUE
        GROUP BY a.id
        ORDER BY a.owner_name`,
    );
    return res.json(rows);
  } catch (err) {
    console.error("[GET /meta/accounts]", err);
    return res.status(500).json({ error: "Internal server error" });
  }
});

module.exports = router;
