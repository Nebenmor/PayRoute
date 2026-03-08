const { query } = require('../db');

// Simulated mid-market rates (1 unit of source = X units of dest).
// In production replace with a live API call (Wise, Open Exchange Rates, etc.)
const RATES = {
  NGN_USD: 0.00065,  NGN_GBP: 0.00051,  NGN_EUR: 0.00060,
  USD_NGN: 1538.46,  GBP_NGN: 1960.78,  EUR_NGN: 1666.67,
  USD_GBP: 0.7900,   USD_EUR: 0.9200,
  GBP_USD: 1.2700,   EUR_USD: 1.0900,
};

const QUOTE_TTL_SECONDS = 300; // 5 minutes

function getRate(src, dst) {
  const key = `${src}_${dst}`;
  const rate = RATES[key];
  if (!rate) throw new Error(`Unsupported currency pair: ${src}/${dst}`);
  // Add a tiny ±0.3% simulated spread so rates feel live
  return rate * (1 + (Math.random() - 0.5) * 0.006);
}

/**
 * Create and persist a new FX quote.
 * sourceAmount is in minor units (e.g. kobo for NGN).
 */
async function createQuote(sourceCurrency, destCurrency, sourceAmount) {
  const rate      = getRate(sourceCurrency, destCurrency);
  const destAmount = Math.round(sourceAmount * rate);
  if (destAmount <= 0) throw new Error('Amount too small to convert');

  const expiresAt = new Date(Date.now() + QUOTE_TTL_SECONDS * 1000);
  const { rows } = await query(
    `INSERT INTO fx_quotes
       (source_currency, dest_currency, rate, source_amount, dest_amount, expires_at)
     VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`,
    [sourceCurrency, destCurrency, rate, sourceAmount, destAmount, expiresAt]
  );
  return rows[0];
}

/**
 * Atomically mark a quote as used (called inside a DB transaction).
 * Throws if expired or already consumed.
 */
async function consumeQuote(client, quoteId) {
  const { rows } = await client.query(
    `UPDATE fx_quotes
        SET used_at = NOW()
      WHERE id = $1 AND expires_at > NOW() AND used_at IS NULL
      RETURNING *`,
    [quoteId]
  );
  if (!rows[0]) throw new Error('FX quote expired or already used');
  return rows[0];
}

module.exports = { createQuote, consumeQuote, QUOTE_TTL_SECONDS };