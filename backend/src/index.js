require('dotenv').config();
const express = require('express');
const cors    = require('cors');
const helmet  = require('helmet');
const morgan  = require('morgan');

const paymentsRouter = require('./routes/payments');
const webhooksRouter = require('./routes/webhooks');
const fxRouter       = require('./routes/fx');

const app  = express();
const PORT = process.env.PORT || 4000;

// ── Security & logging ────────────────────────────────────────
app.use(helmet());
app.use(morgan('dev'));
app.use(cors({
  origin: process.env.FRONTEND_URL || 'http://localhost:3000',
  methods: ['GET', 'POST', 'PUT', 'PATCH'],
}));

// ── Body parsing ──────────────────────────────────────────────
// Webhook route needs the raw body for HMAC verification.
// All other routes get parsed JSON.
app.use((req, res, next) => {
  if (req.path.startsWith('/webhooks')) {
    let data = '';
    req.on('data', chunk => { data += chunk; });
    req.on('end', () => {
      req.rawBody = data;
      try { req.body = JSON.parse(data); } catch (_) { req.body = {}; }
      next();
    });
  } else {
    express.json()(req, res, next);
  }
});

// ── Routes ────────────────────────────────────────────────────
app.use('/payments', paymentsRouter);
app.use('/webhooks', webhooksRouter);
app.use('/fx',       fxRouter);

app.get('/health', (_req, res) => res.json({ status: 'ok', ts: new Date() }));

// ── Error handler ─────────────────────────────────────────────
app.use((err, _req, res, _next) => {
  console.error('[unhandled]', err);
  res.status(500).json({ error: 'Internal server error' });
});

app.listen(PORT, () => {
  console.log(`PayRoute backend listening on port ${PORT}`);
});

module.exports = app; // for tests