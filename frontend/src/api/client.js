import axios from 'axios';

const api = axios.create({
  baseURL: import.meta.env.VITE_API_URL || '',
  headers: { 'Content-Type': 'application/json' },
  timeout: 15000,
});

// ── Payments ──────────────────────────────────────────────────

export const getPayments = (params = {}) =>
  api.get('/payments', { params }).then(r => r.data);

export const getPayment = (id) =>
  api.get(`/payments/${id}`).then(r => r.data);

export const createPayment = (payload, idempotencyKey) =>
  api.post('/payments', payload, {
    headers: { 'Idempotency-Key': idempotencyKey },
  }).then(r => r.data);

export const getAccounts = () =>
  api.get('/payments/meta/accounts').then(r => r.data);

// ── FX ────────────────────────────────────────────────────────

export const getQuote = (payload) =>
  api.post('/fx/quote', payload).then(r => r.data);

export default api;