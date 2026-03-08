/**
 * Payment logic tests.
 * These tests run against a real test database (DB_NAME=payroute_test).
 * Set NODE_ENV=test to disable the simulated provider failure rate.
 */

process.env.NODE_ENV = 'test';
require('dotenv').config();

const request = require('supertest');
const app     = require('../src/index');
const db      = require('../src/db');

const SENDER_ID    = 'aaaaaaaa-0000-0000-0000-000000000001';
const RECIPIENT_ID = 'bbbbbbbb-0000-0000-0000-000000000001';

afterAll(async () => {
  await db.pool.end();
});

describe('POST /payments', () => {
  it('creates a payment and returns 201', async () => {
    const res = await request(app)
      .post('/payments')
      .set('Idempotency-Key', `test-${Date.now()}`)
      .send({
        sender_account_id:    SENDER_ID,
        recipient_name:       'Test Supplier',
        recipient_account_no: 'US123456789',
        recipient_country:    'US',
        recipient_account_id: RECIPIENT_ID,
        source_currency:      'NGN',
        dest_currency:        'USD',
        source_amount:        1000000,  // 10,000 NGN in kobo
      });

    expect(res.status).toBe(201);
    expect(res.body.status).toBe('processing');
    expect(res.body.reference).toMatch(/^TXN-/);
    expect(res.body.amount.source).toBe(1000000);
  });

  it('returns 422 for insufficient funds', async () => {
    const res = await request(app)
      .post('/payments')
      .set('Idempotency-Key', `test-insuf-${Date.now()}`)
      .send({
        sender_account_id:    SENDER_ID,
        recipient_name:       'Test',
        recipient_account_no: '123',
        recipient_country:    'US',
        source_currency:      'NGN',
        dest_currency:        'USD',
        source_amount:        999999999999, // way more than balance
      });

    expect(res.status).toBe(422);
    expect(res.body.error).toMatch(/insufficient/i);
  });

  it('returns the same response for a repeated idempotency key', async () => {
    const key = `idem-test-${Date.now()}`;
    const payload = {
      sender_account_id:    SENDER_ID,
      recipient_name:       'Idempotency Test',
      recipient_account_no: 'US987',
      recipient_country:    'US',
      recipient_account_id: RECIPIENT_ID,
      source_currency:      'NGN',
      dest_currency:        'USD',
      source_amount:        500000,
    };

    const first  = await request(app).post('/payments').set('Idempotency-Key', key).send(payload);
    const second = await request(app).post('/payments').set('Idempotency-Key', key).send(payload);

    expect(first.status).toBe(201);
    expect(second.status).toBe(201);
    expect(first.body.id).toBe(second.body.id);
  });

  it('returns 400 for missing fields', async () => {
    const res = await request(app).post('/payments').send({ source_currency: 'NGN' });
    expect(res.status).toBe(400);
  });
});

describe('GET /payments/:id', () => {
  it('returns 404 for unknown id', async () => {
    const res = await request(app).get('/payments/00000000-0000-0000-0000-000000000000');
    expect(res.status).toBe(404);
  });

  it('returns transaction with timeline and ledger entries', async () => {
    // Create a payment first
    const create = await request(app)
      .post('/payments')
      .set('Idempotency-Key', `detail-test-${Date.now()}`)
      .send({
        sender_account_id:    SENDER_ID,
        recipient_name:       'Detail Test',
        recipient_account_no: 'UK999',
        recipient_country:    'GB',
        recipient_account_id: RECIPIENT_ID,
        source_currency:      'NGN',
        dest_currency:        'USD',
        source_amount:        200000,
      });

    expect(create.status).toBe(201);

    const res = await request(app).get(`/payments/${create.body.id}`);
    expect(res.status).toBe(200);
    expect(res.body.timeline.length).toBeGreaterThan(0);
    expect(res.body.ledger_entries.length).toBeGreaterThan(0);
  });
});

describe('GET /payments', () => {
  it('returns paginated results', async () => {
    const res = await request(app).get('/payments?limit=5&page=1');
    expect(res.status).toBe(200);
    expect(res.body.data).toBeInstanceOf(Array);
    expect(res.body.pagination).toBeDefined();
  });

  it('filters by status', async () => {
    const res = await request(app).get('/payments?status=processing');
    expect(res.status).toBe(200);
    res.body.data.forEach(t => expect(t.status).toBe('processing'));
  });
});

describe('POST /webhooks/provider', () => {
  const crypto = require('crypto');

  function sign(body) {
    return crypto
      .createHmac('sha256', process.env.WEBHOOK_SECRET || 'dev_webhook_secret')
      .update(body)
      .digest('hex');
  }

  it('returns 200 for unknown reference (graceful ignore)', async () => {
    const body = JSON.stringify({
      event_id:  `evt-unknown-${Date.now()}`,
      reference: 'PRV-DOESNOTEXIST',
      status:    'completed',
    });
    const res = await request(app)
      .post('/webhooks/provider')
      .set('Content-Type', 'application/json')
      .set('x-webhook-signature', sign(body))
      .send(body);

    expect(res.status).toBe(200);
  });

  it('returns 200 for invalid signature (logs and continues)', async () => {
    const body = JSON.stringify({ event_id: `evt-badsig-${Date.now()}`, reference: 'X', status: 'completed' });
    const res = await request(app)
      .post('/webhooks/provider')
      .set('Content-Type', 'application/json')
      .set('x-webhook-signature', 'badhex1234')
      .send(body);

    expect(res.status).toBe(200);
  });
});