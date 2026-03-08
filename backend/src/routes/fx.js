const express = require('express');
const router  = express.Router();
const { createQuote, QUOTE_TTL_SECONDS } = require('../services/fxService');

// POST /fx/quote — get a rate preview before initiating payment
router.post('/quote', async (req, res) => {
  const { source_currency, dest_currency, source_amount } = req.body;
  if (!source_currency || !dest_currency || !source_amount) {
    return res.status(400).json({ error: 'source_currency, dest_currency, source_amount required' });
  }
  if (!Number.isInteger(source_amount) || source_amount <= 0) {
    return res.status(400).json({ error: 'source_amount must be a positive integer (minor units)' });
  }
  try {
    const quote = await createQuote(source_currency, dest_currency, source_amount);
    return res.json({
      quote_id:        quote.id,
      rate:            parseFloat(quote.rate),
      source_currency: quote.source_currency,
      dest_currency:   quote.dest_currency,
      source_amount:   quote.source_amount,
      dest_amount:     quote.dest_amount,
      expires_at:      quote.expires_at,
      valid_for_seconds: QUOTE_TTL_SECONDS,
    });
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
});

module.exports = router;