const express = require('express');
const router  = express.Router();

const db = require('../db');
const { verifyWebhookSignature }        = require('../services/providerService');
const { reverseDebit, crossCurrencyTransfer } = require('../services/ledgerService');

// Valid state machine transitions — prevents illegal status jumps
const ALLOWED_TRANSITIONS = {
  processing: ['completed', 'failed'],
  // Allow completed → reversed for future partial-settlement scenario
  completed:  ['reversed'],
};

function canTransition(from, to) {
  return (ALLOWED_TRANSITIONS[from] || []).includes(to);
}

/**
 * POST /webhooks/provider
 *
 * Design decisions documented here:
 *
 * 1. We return 200 even for unknown transaction references.
 *    Reason: returning 4xx causes most providers to retry indefinitely,
 *    flooding our logs. Unknown refs might be from a prior system or
 *    test events — we log and ignore gracefully.
 *
 * 2. Raw body is logged BEFORE any processing.
 *    Reason: if processing crashes, we have the event and can replay it.
 *
 * 3. Idempotency via provider_event_id UNIQUE constraint.
 *    Reason: the DB prevents double-processing even if the handler runs twice
 *    concurrently (the second INSERT will conflict and we return early).
 */
router.post('/provider', async (req, res) => {
  const rawBody  = req.rawBody;   // set by express raw-body middleware in index.js
  const signature = req.headers['x-webhook-signature'];

  // ── Step 1: Log the raw event immediately, before any processing ──
  let webhookEventId;
  try {
    const signatureValid = signature ? verifyWebhookSignature(rawBody, signature) : false;
    let parsed = null;
    try { parsed = JSON.parse(rawBody); } catch (_) {}

    const providerEventId = parsed?.event_id || null;

    // UNIQUE constraint on provider_event_id handles concurrent duplicate delivery
    const { rows } = await db.query(
      `INSERT INTO webhook_events
         (provider_event_id, raw_headers, raw_body, signature_valid, parsed_body)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (provider_event_id) DO NOTHING
       RETURNING id`,
      [
        providerEventId,
        JSON.stringify(req.headers),
        rawBody,
        signatureValid,
        parsed ? JSON.stringify(parsed) : null,
      ]
    );

    if (!rows[0]) {
      // Duplicate event — already processed or being processed
      console.log(`[webhook] Duplicate event ${providerEventId} — ignored`);
      return res.status(200).json({ received: true, duplicate: true });
    }

    webhookEventId = rows[0].id;

    // ── Step 2: Reject invalid signatures ──
    if (!signatureValid) {
      await db.query(
        `UPDATE webhook_events
            SET processing_status = 'failed', processing_error = 'Invalid signature'
          WHERE id = $1`,
        [webhookEventId]
      );
      // Return 200 to avoid provider retrying — this is a security concern we log
      console.warn('[webhook] Invalid signature received');
      return res.status(200).json({ received: true, error: 'Invalid signature' });
    }

    if (!parsed) {
      await markFailed(webhookEventId, 'Unparseable body');
      return res.status(200).json({ received: true, error: 'Unparseable body' });
    }

    const { reference, status: newStatus, amount, event_id } = parsed;

    // ── Step 3: Look up the transaction ──
    const { rows: txnRows } = await db.query(
      `SELECT * FROM transactions WHERE provider_reference = $1`,
      [reference]
    );

    if (!txnRows[0]) {
      // Unknown reference — log and return 200 (see design note above)
      await db.query(
        `UPDATE webhook_events
            SET processing_status = 'ignored',
                processing_error  = 'Unknown provider reference'
          WHERE id = $1`,
        [webhookEventId]
      );
      console.warn(`[webhook] Unknown reference: ${reference}`);
      return res.status(200).json({ received: true });
    }

    const txn = txnRows[0];

    // ── Step 4: Validate state transition ──
    if (!canTransition(txn.status, newStatus)) {
      await db.query(
        `UPDATE webhook_events
            SET processing_status = 'ignored',
                processing_error  = $1
          WHERE id = $2`,
        [`Invalid transition: ${txn.status} → ${newStatus}`, webhookEventId]
      );
      console.warn(`[webhook] Invalid transition ${txn.status} → ${newStatus} for ${reference}`);
      return res.status(200).json({ received: true });
    }

    // ── Step 5: Process outcome atomically ──
    await db.withTransaction(async (client) => {
      if (newStatus === 'completed') {
        // Update transaction
        await client.query(
          `UPDATE transactions
              SET status = 'completed', completed_at = NOW(), updated_at = NOW()
            WHERE id = $1`,
          [txn.id]
        );
        await client.query(
          `INSERT INTO transaction_status_history (transaction_id, from_status, to_status, reason)
           VALUES ($1, $2, 'completed', 'Provider confirmed success')`,
          [txn.id, txn.status]
        );
        // Note: recipient was already credited during payment initiation
        // (crossCurrencyTransfer ran at POST /payments time).
        // If recipient is external only, credit would happen here instead.

      } else if (newStatus === 'failed') {
        // Reverse the sender's debit
        await reverseDebit(client, {
          transactionId: txn.id,
          accountId:     txn.sender_account_id,
          currencyCode:  txn.source_currency,
          amount:        txn.source_amount,
        });

        await client.query(
          `UPDATE transactions
              SET status = 'failed', failed_at = NOW(), updated_at = NOW()
            WHERE id = $1`,
          [txn.id]
        );
        await client.query(
          `INSERT INTO transaction_status_history (transaction_id, from_status, to_status, reason)
           VALUES ($1, $2, 'failed', 'Provider reported failure — funds reversed')`,
          [txn.id, txn.status]
        );
      }

      // Mark webhook processed
      await client.query(
        `UPDATE webhook_events
            SET processing_status = 'processed',
                transaction_id    = $1,
                processed_at      = NOW()
          WHERE id = $2`,
        [txn.id, webhookEventId]
      );
    });

    return res.status(200).json({ received: true });

  } catch (err) {
    console.error('[webhook] Error:', err.message);
    if (webhookEventId) await markFailed(webhookEventId, err.message);
    // Always return 200 — provider must not retry on our processing errors
    return res.status(200).json({ received: true, error: 'Processing error' });
  }
});

async function markFailed(id, error) {
  try {
    await db.query(
      `UPDATE webhook_events SET processing_status = 'failed', processing_error = $1 WHERE id = $2`,
      [error, id]
    );
  } catch (_) {}
}

module.exports = router;