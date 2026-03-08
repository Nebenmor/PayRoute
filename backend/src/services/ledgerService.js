/**
 * Ledger Service — double-entry bookkeeping.
 *
 * Every balance movement creates TWO ledger entries that share an entry_group:
 *   1. A DEBIT  on the source account  (balance goes down)
 *   2. A CREDIT on the dest   account  (balance goes up)
 *
 * All functions accept a pg `client` so they run inside the caller's transaction.
 */

const { v4: uuidv4 } = require("uuid");

/**
 * Lock and read a single account_balance row FOR UPDATE.
 * Throws if the balance row does not exist.
 */
async function lockBalance(client, accountId, currencyCode) {
  const { rows } = await client.query(
    `SELECT * FROM account_balances
      WHERE account_id = $1 AND currency_code = $2
      FOR UPDATE`,
    [accountId, currencyCode],
  );
  if (!rows[0])
    throw new Error(`No ${currencyCode} balance for account ${accountId}`);
  return rows[0];
}

/**
 * Debit an account: reduce balance, write ledger entry.
 */
async function debit(
  client,
  { transactionId, accountId, currencyCode, amount, description, entryGroup },
) {
  const bal = await lockBalance(client, accountId, currencyCode);
  const numAmount = BigInt(amount);
  const numBalance = BigInt(bal.balance);
  if (numBalance < numAmount) throw new Error("Insufficient funds");

  const balanceAfter = numBalance - numAmount;

  await client.query(
    `UPDATE account_balances SET balance = $1, updated_at = NOW()
      WHERE account_id = $2 AND currency_code = $3`,
    [balanceAfter.toString(), accountId, currencyCode],
  );

  const { rows } = await client.query(
    `INSERT INTO ledger_entries
       (transaction_id, account_id, currency_code, entry_type, amount,
        balance_before, balance_after, description, entry_group)
     VALUES ($1,$2,$3,'debit',$4,$5,$6,$7,$8) RETURNING *`,
    [
      transactionId,
      accountId,
      currencyCode,
      numAmount.toString(),
      numBalance.toString(),
      balanceAfter.toString(),
      description,
      entryGroup,
    ],
  );
  return rows[0];
}

/**
 * Credit an account: increase balance, write ledger entry.
 */
async function credit(
  client,
  { transactionId, accountId, currencyCode, amount, description, entryGroup },
) {
  const bal = await lockBalance(client, accountId, currencyCode);
  const numAmount = BigInt(amount);
  const numBalance = BigInt(bal.balance);
  const balanceAfter = numBalance + numAmount;

  await client.query(
    `UPDATE account_balances SET balance = $1, updated_at = NOW()
      WHERE account_id = $2 AND currency_code = $3`,
    [balanceAfter.toString(), accountId, currencyCode],
  );

  const { rows } = await client.query(
    `INSERT INTO ledger_entries
       (transaction_id, account_id, currency_code, entry_type, amount,
        balance_before, balance_after, description, entry_group)
     VALUES ($1,$2,$3,'credit',$4,$5,$6,$7,$8) RETURNING *`,
    [
      transactionId,
      accountId,
      currencyCode,
      numAmount.toString(),
      numBalance.toString(),
      balanceAfter.toString(),
      description,
      entryGroup,
    ],
  );
  return rows[0];
}

/**
 * Paired debit + credit in the SAME currency.
 * Used when sender and recipient hold the same currency (rare, but supported).
 */
async function transfer(
  client,
  {
    transactionId,
    fromAccountId,
    toAccountId,
    currencyCode,
    amount,
    description,
  },
) {
  const group = uuidv4();
  const d = await debit(client, {
    transactionId,
    accountId: fromAccountId,
    currencyCode,
    amount,
    description: `${description} (debit)`,
    entryGroup: group,
  });
  const c = await credit(client, {
    transactionId,
    accountId: toAccountId,
    currencyCode,
    amount,
    description: `${description} (credit)`,
    entryGroup: group,
  });
  return [d, c];
}

/**
 * Cross-currency payment: debit NGN from sender, credit USD to recipient.
 * The FX suspense account absorbs the currency mismatch.
 */
const FX_SUSPENSE_ACCOUNT_ID = "00000000-0000-0000-0000-000000000001";

async function crossCurrencyTransfer(
  client,
  {
    transactionId,
    senderAccountId,
    recipientAccountId,
    sourceCurrency,
    destCurrency,
    sourceAmount,
    destAmount,
  },
) {
  const group = uuidv4();

  // Leg 1: debit sender in source currency
  await debit(client, {
    transactionId,
    accountId: senderAccountId,
    currencyCode: sourceCurrency,
    amount: sourceAmount,
    description: "Cross-border payment — sender debit",
    entryGroup: group,
  });

  // Leg 2: credit suspense in source currency (receives the NGN)
  await credit(client, {
    transactionId,
    accountId: FX_SUSPENSE_ACCOUNT_ID,
    currencyCode: sourceCurrency,
    amount: sourceAmount,
    description: "Cross-border payment — FX suspense credit (source)",
    entryGroup: group,
  });

  const group2 = uuidv4();

  // Leg 3: debit suspense in dest currency (pays out the USD/GBP/etc)
  await debit(client, {
    transactionId,
    accountId: FX_SUSPENSE_ACCOUNT_ID,
    currencyCode: destCurrency,
    amount: destAmount,
    description: "Cross-border payment — FX suspense debit (dest)",
    entryGroup: group2,
  });

  // Leg 4: credit recipient in dest currency
  await credit(client, {
    transactionId,
    accountId: recipientAccountId,
    currencyCode: destCurrency,
    amount: destAmount,
    description: "Cross-border payment — recipient credit",
    entryGroup: group2,
  });
}

/**
 * Reverse a prior debit: give the sender their money back.
 * Used when a payment fails after the debit was already applied.
 */
async function reverseDebit(
  client,
  { transactionId, accountId, currencyCode, amount },
) {
  const group = uuidv4();
  await credit(client, {
    transactionId,
    accountId,
    currencyCode,
    amount,
    description: "Payment reversal — funds returned to sender",
    entryGroup: group,
  });
  // Counter-entry: debit suspense to balance the books
  await debit(client, {
    transactionId,
    accountId: FX_SUSPENSE_ACCOUNT_ID,
    currencyCode,
    amount,
    description: "Payment reversal — suspense contra entry",
    entryGroup: group,
  });
}

module.exports = {
  debit,
  credit,
  transfer,
  crossCurrencyTransfer,
  reverseDebit,
  lockBalance,
};
