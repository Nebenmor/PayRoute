const { query } = require('../db');

/**
 * Idempotency middleware for POST endpoints.
 *
 * If an Idempotency-Key header is present:
 *   - On first request: process normally, then store the response.
 *   - On repeat request: return the stored response immediately.
 *
 * This prevents duplicate payments if a client retries due to a network error.
 */
function idempotency(req, res, next) {
  const key = req.headers['idempotency-key'];
  if (!key) return next(); // key is optional; caller proceeds without protection

  req.idempotencyKey = key;

  // Intercept res.json so we can capture the response for storage
  const originalJson = res.json.bind(res);
  res.json = async function (body) {
    // Only store successful or deterministic error responses
    if (res.statusCode < 500) {
      try {
        await query(
          `INSERT INTO idempotency_keys (key, response_status, response_body)
           VALUES ($1, $2, $3)
           ON CONFLICT (key) DO NOTHING`,
          [key, res.statusCode, JSON.stringify(body)]
        );
      } catch (err) {
        console.error('[idempotency] Failed to store key:', err.message);
      }
    }
    return originalJson(body);
  };

  next();
}

/**
 * Check if an idempotency key has already been used.
 * Call this BEFORE processing the request.
 * Returns the stored response, or null if this is a fresh request.
 */
async function checkIdempotencyKey(key) {
  if (!key) return null;
  const { rows } = await query(
    'SELECT response_status, response_body FROM idempotency_keys WHERE key = $1',
    [key]
  );
  return rows[0] || null;
}

module.exports = { idempotency, checkIdempotencyKey };