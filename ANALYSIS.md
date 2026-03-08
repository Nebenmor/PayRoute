# PayRoute — Written Analysis

---

## 4A: Code Review

The junior developer's webhook handler has **seven distinct issues**, ranging from security vulnerabilities to critical financial correctness bugs.

---

### Issue 1: Signature is checked for presence but never verified

**Problem:** The code returns 401 if the signature header is missing, but it never actually validates the HMAC value. Any request with *any* value in `x-webhook-signature` passes through.

**Why it matters in payments:** A malicious actor can send a fabricated webhook marking a `failed` payment as `completed`, crediting a recipient who was never actually paid. Or they can forge a `failed` event to trigger a refund, double-spending funds.

**Fix:**
```js
const expected = crypto.createHmac('sha256', process.env.WEBHOOK_SECRET)
  .update(rawBody).digest('hex');
if (!crypto.timingSafeEqual(Buffer.from(signature, 'hex'), Buffer.from(expected, 'hex'))) {
  return res.status(200).json({ received: true, error: 'Invalid signature' });
}
```
Note: use `timingSafeEqual` to prevent timing attacks. Also note we return 200, not 401 — see Issue 7.

---

### Issue 2: No idempotency — duplicate webhooks cause double-credits

**Problem:** If the provider sends the same webhook event twice (common — providers retry on non-200), the handler will run twice. For a `completed` event, this credits the recipient twice. For `failed`, it refunds the sender twice.

**Why it matters in payments:** This is a direct money-creation bug. The second run executes `balance = balance + amount` again, with no check that it already ran.

**Fix:** Store a unique event ID in the database and use it as a deduplication key:
```js
// Provider includes event_id in payload
const result = await db.query(
  `INSERT INTO webhook_events (provider_event_id, ...) VALUES ($1, ...)
   ON CONFLICT (provider_event_id) DO NOTHING RETURNING id`,
  [payload.event_id, ...]
);
if (!result.rows[0]) return res.status(200).json({ received: true, duplicate: true });
```

---

### Issue 3: No raw body logging before processing

**Problem:** The event is processed directly without first persisting it. If the process crashes mid-handler, the event is gone.

**Why it matters in payments:** Lost webhook events mean payments stuck in `processing` forever with no way to recover. Operations has no audit trail. Reconciliation becomes manual.

**Fix:** Insert into `webhook_events` as the very first database operation — before any business logic. If everything else fails, you can replay from the log.

---

### Issue 4: No database transaction — partial updates are possible

**Problem:** The `UPDATE transactions` and `UPDATE accounts SET balance` calls are separate queries with no wrapping transaction. If the process crashes between them, the transaction status is updated but the balance is not (or vice versa).

**Why it matters in payments:** A `completed` status with no balance credit means the recipient is owed money but their account doesn't reflect it. A `failed` status with no refund means the sender is debited and never refunded. Both are financial integrity failures.

**Fix:** Wrap the entire state change in `BEGIN`/`COMMIT`:
```js
await db.query('BEGIN');
try {
  await db.query('UPDATE transactions SET status = ...');
  await db.query('UPDATE accounts SET balance = ...');
  await db.query('COMMIT');
} catch (err) {
  await db.query('ROLLBACK');
  throw err;
}
```

---

### Issue 5: No state machine validation — illegal transitions are allowed

**Problem:** There is no check that the transition is valid. A `failed` event on an already `completed` transaction would decrement the sender's balance again (a free refund). A `completed` event on an already `completed` transaction would double-credit the recipient.

**Why it matters in payments:** This is the most dangerous bug in combination with Issue 2 — any provider bug or replay attack that sends duplicate events will corrupt balances.

**Fix:**
```js
const ALLOWED = { processing: ['completed', 'failed'] };
if (!(ALLOWED[transaction.rows[0].status] || []).includes(payload.status)) {
  // Log and return 200 — not an error, just an invalid transition
  return res.status(200).json({ received: true });
}
```

---

### Issue 6: `payload.amount` is used to credit the recipient — wrong amount source

**Problem:** On line `balance = balance + $1` for the `completed` case, the code uses `payload.amount` (the amount the provider reports). It should use the amount already recorded in the transaction (`transaction.rows[0].dest_amount`).

**Why it matters in payments:** The provider could send any amount value. Using it directly means a malicious or buggy payload could credit an arbitrary sum. The correct amount was agreed at payment initiation time and locked in the transaction record.

**Fix:** Use `transaction.rows[0].dest_amount`, not `payload.amount`.

---

### Issue 7: Returns 404 for unknown transaction references

**Problem:** The handler returns `res.status(404).send(...)` when the transaction is not found.

**Why it matters in payments:** Most payment providers treat any non-2xx response as a failure and **retry** the webhook, sometimes hundreds of times with exponential backoff. An unknown reference might be from a test event, a different environment, or a prior system. Returning 404 floods your logs and may exhaust provider retry budgets for real events.

**Fix:** Return `200 OK` for unknown references, log the event as `ignored`, and move on. This is documented in the implementation:
```js
// Unknown reference — log and return 200
return res.status(200).json({ received: true });
```

---

## 4B: Failure Scenarios

---

### 1. Double-spend: two concurrent payments, only enough balance for one

**How this implementation handles it:**

The `POST /payments` route uses `SELECT ... FOR UPDATE` inside a serializable database transaction:

```js
// routes/payments.js — inside withTransaction()
const { rows: balRows } = await client.query(
  `SELECT balance FROM account_balances
    WHERE account_id = $1 AND currency_code = $2
    FOR UPDATE`,
  [sender_account_id, source_currency]
);
```

`FOR UPDATE` acquires a row-level lock on the balance row. The second concurrent request must wait until the first transaction commits or rolls back before it can read the balance. When it finally reads, the first payment has already debited the balance, so the check `balance < source_amount` correctly throws `Insufficient funds`.

This prevents overdraft at the database level regardless of application-level concurrency. No application-level mutex or Redis lock is needed — PostgreSQL's MVCC handles it.

---

### 2. Webhook arrives before the transaction is written to the database

**How this implementation handles it:**

The webhook handler looks up the transaction by `provider_reference`. When a payment is submitted to the provider, the `provider_reference` is written *after* the DB transaction commits (step 12 in `routes/payments.js`). If a webhook arrives before this, the lookup returns no row, and the webhook is logged as `ignored` with the reason `Unknown provider reference` — returning 200 so the provider doesn't panic.

The provider will retry (per their retry policy). By the time the next retry arrives (usually seconds to minutes later), the transaction record and `provider_reference` will be committed and the webhook processes normally.

This is a timing window but not a data-loss scenario — the raw webhook is always persisted before any lookup, so it can also be manually replayed.

In production, I'd add an explicit reconciliation job that scans for `processing` transactions older than N minutes and re-fetches their status from the provider API directly.

---

### 3. FX rate is stale — user confirms 10 minutes after quoting

**How this implementation handles it:**

FX quotes have a `expires_at` set to 5 minutes (`QUOTE_TTL_SECONDS = 300`). The `consumeQuote` function in `fxService.js` runs an atomic update:

```sql
UPDATE fx_quotes
   SET used_at = NOW()
 WHERE id = $1 AND expires_at > NOW() AND used_at IS NULL
 RETURNING *
```

If `expires_at` has passed, no row is returned and the function throws `FX quote expired or already used`. The payment fails with a clear error message. The user must return to the form, get a fresh quote, and reconfirm.

This is the correct financial behaviour — executing at a stale rate in a 3% moved market means either the customer is overcharged or PayRoute takes a 3% loss on the FX spread. Neither is acceptable.

In production, the frontend countdown timer (showing "rate expires in 4:32") makes the UX smooth — the user knows to act quickly.

---

### 4. Partial settlement — provider says completed but recipient's bank rejects 2 days later

**How this implementation handles it:**

This scenario requires a `reversed` status that the current schema supports. The ledger model is designed to handle it via a **compensating entry** approach:

1. A new webhook (or manual ops action) arrives with status `reversed`.
2. The state machine allows `completed → reversed`.
3. `reverseDebit` in `ledgerService.js` creates new ledger entries — it does **not** modify existing ones. The original credit stands as a historical record. New entries: credit the sender back, debit the suspense account.
4. Transaction status moves to `reversed` with a `reversed_at` timestamp.

The key principle: **ledger entries are immutable**. You never edit or delete them. Every correction is a new entry. This is standard double-entry bookkeeping — the audit trail is complete and auditors can reconstruct every balance state at any point in time.

What I'd add: a `reversal_reason` field on transactions and a `parent_transaction_id` to link the reversal to the original, so the ops team can see the full chain in the dashboard.

---

### 5. Provider timeout — 30 seconds, unknown receipt status

**How this implementation handles it:**

In `routes/payments.js`, the provider submission is deliberately placed **after** the database transaction commits (step 12). This means the debit and the `processing` status are already durable before we even call the provider. If the HTTP call times out:

```js
try {
  const result = await submitPayment({ ... });
  // store provider_reference
} catch (provErr) {
  console.error('[payments] Provider submission failed:', provErr.message);
  // Don't fail the API call — transaction stays in 'processing'
}
```

The transaction remains in `processing` with no `provider_reference`. The API returns 201 to the caller so they know the payment was accepted.

The correct recovery: a background reconciliation job (not yet implemented) that:
1. Queries the provider's API with our internal reference to check if they received it.
2. If yes: stores the `provider_reference` and awaits the outcome webhook.
3. If no: retries submission once, or marks as `failed` and triggers reversal.

**What you must not do:** retry immediately in the same request handler. The provider may have received the request and timed out on the response — a retry could double-submit. Always use an idempotency key on the outbound provider call too.

---

## 4C: Production Readiness

The five most critical changes before handling real money:

---

### 1. Outbound provider call idempotency + retry queue

**Why it matters:** The current implementation fires a single HTTP call to the provider. If it times out or the process restarts, the payment is stranded in `processing` with no way to recover automatically. At scale this means daily manual reconciliation work and delayed settlements.

**Implementation:** Add a `provider_submissions` table. Before calling the provider, write a record with a stable idempotency key (`txn_id` works). Use a background job (e.g. pg-boss or BullMQ) that picks up `processing` transactions without a `provider_reference` and retries submission using the same idempotency key. The provider deduplicates on their end, so retries are safe.

**Failure mode prevented:** Payments stranded in `processing` forever; unrecoverable funds.

---

### 2. Database connection resilience + read replica

**Why it matters:** The current pool has a 2-second connection timeout. Under load spikes or a momentary DB blip, every in-flight payment request fails. Worse, a failed `withTransaction` call during the ledger write could leave a half-committed state if error handling is imperfect.

**Implementation:** Add connection retry with exponential backoff on startup. Use PgBouncer as a connection pooler to handle burst traffic. For the payment list/read endpoints, route queries to a read replica — this prevents reporting queries from competing with transactional writes for connections.

**Failure mode prevented:** Cascading failures where a brief DB overload takes down the entire payment API.

---

### 3. Webhook replay and reconciliation dashboard

**Why it matters:** Webhooks can be missed (provider outage), malformed, or arrive out of order. Without a replay mechanism, any webhook miss means a payment is permanently stuck. The raw `webhook_events` table already captures everything — but without tooling, ops can't act on it.

**Implementation:** Build an internal endpoint (`POST /admin/webhooks/:id/replay`) that re-runs the processing logic on a stored raw event. Add a reconciliation job that daily compares `processing` transactions older than 1 hour against the provider's transaction API. Surface `ignored` and `failed` webhook events in the ops dashboard with a replay button.

**Failure mode prevented:** Permanently stuck payments; manual money movement to fix reconciliation gaps.

---

### 4. Secrets management and audit logging

**Why it matters:** The current implementation reads `WEBHOOK_SECRET` and DB credentials from environment variables. In production, these must be rotated regularly. More importantly, every balance-changing operation must produce an immutable audit log tied to an operator identity — regulators (CBN, etc.) require this.

**Implementation:** Move secrets to AWS Secrets Manager or HashiCorp Vault with automatic rotation. Add an `audit_log` table that records every API call that mutates state: `(who, what, when, before_state, after_state)`. Instrument the payments and webhook routes to write to this log. Never log raw request bodies that may contain account numbers.

**Failure mode prevented:** Credential compromise without rotation window; inability to answer "who approved this payment" in a regulatory audit.

---

### 5. Fraud controls and rate limiting

**Why it matters:** The current API has no limits. A compromised API key or a buggy client can initiate thousands of payments in seconds. A single sender draining their account via concurrent requests is partially prevented by `FOR UPDATE`, but there is no velocity check, no sanction screening, and no anomaly detection.

**Implementation:** Add per-account rate limiting (e.g. max 10 payment initiations per minute per account) enforced at the database or Redis level. Integrate a sanctions screening API (e.g. Comply Advantage) before payment submission — return 403 with a compliance hold reason if the recipient hits a watchlist. Add a `risk_score` field to transactions and block automatic processing above a threshold pending manual review.

**Failure mode prevented:** Fraudulent bulk payments; regulatory fines for sanctions violations; reputational damage from enabling money laundering.