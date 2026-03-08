/**
 * Provider Service — simulates the downstream payment provider.
 *
 * In production this would be an HTTP call to a real provider (e.g. Flutterwave,
 * Thunes, Currencycloud). The provider acknowledges immediately and later sends
 * a webhook with the final outcome.
 */

const crypto = require('crypto');

/**
 * Submit a payment to the downstream provider.
 * Returns a provider_reference that we store and later match against webhooks.
 */
async function submitPayment({ transactionId, reference, amount, currency, recipientName, recipientAccountNo, recipientCountry }) {
  // Simulate a short network delay
  await new Promise(r => setTimeout(r, 150));

  // Simulate an occasional submission failure (~5% of the time in dev)
  if (process.env.NODE_ENV !== 'test' && Math.random() < 0) {
    throw new Error('Provider temporarily unavailable');
  }

  const providerReference = `PRV-${Date.now()}-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;

  console.log(`[provider] Submitted ${reference} → ${providerReference}`);
  return { providerReference };
}

/**
 * Verify an inbound webhook signature.
 * Provider computes: HMAC-SHA256(secret, rawBody) and sends it in X-Webhook-Signature.
 */
function verifyWebhookSignature(rawBody, signature) {
  const secret = process.env.WEBHOOK_SECRET || 'dev_webhook_secret';
  const expected = crypto
    .createHmac('sha256', secret)
    .update(rawBody)
    .digest('hex');

  // Constant-time comparison to prevent timing attacks
  try {
    return crypto.timingSafeEqual(
      Buffer.from(signature, 'hex'),
      Buffer.from(expected,  'hex')
    );
  } catch {
    return false;
  }
}

module.exports = { submitPayment, verifyWebhookSignature };