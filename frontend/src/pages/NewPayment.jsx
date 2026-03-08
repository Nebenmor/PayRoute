import { useState, useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { getAccounts, getQuote, createPayment } from '../api/client';
import PageHeader from '../components/PageHeader';
import { v4 as uuidv4 } from 'uuid';

const DEST_CURRENCIES = ['USD', 'GBP', 'EUR', 'KES', 'GHS'];
const COUNTRIES = [
  { code: 'US', name: 'United States' }, { code: 'GB', name: 'United Kingdom' },
  { code: 'DE', name: 'Germany' },       { code: 'FR', name: 'France' },
  { code: 'KE', name: 'Kenya' },         { code: 'GH', name: 'Ghana' },
  { code: 'CA', name: 'Canada' },        { code: 'AU', name: 'Australia' },
];

function formatBalance(balance, currency) {
  return `${(balance / 100).toLocaleString('en-NG', { minimumFractionDigits: 2 })} ${currency}`;
}

export default function NewPayment() {
  const navigate = useNavigate();

  const [accounts, setAccounts]   = useState([]);
  const [form, setForm]           = useState({
    sender_account_id:    '',
    recipient_name:       '',
    recipient_account_no: '',
    recipient_country:    'US',
    dest_currency:        'USD',
    source_amount_display: '',  // what user types (in full NGN units)
  });
  const [quote, setQuote]         = useState(null);
  const [quotingError, setQuotingError] = useState(null);
  const [quoting, setQuoting]     = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError]         = useState(null);
  const quoteTimer = useRef(null);

  // Load sender accounts on mount
  useEffect(() => {
    getAccounts()
      .then(data => {
        setAccounts(data);
        if (data[0]) setForm(f => ({ ...f, sender_account_id: data[0].id }));
      })
      .catch(() => {});
  }, []);

  const set = (field, value) => setForm(f => ({ ...f, [field]: value }));

  // Debounced FX quote fetch whenever amount, currencies change
  useEffect(() => {
    setQuote(null);
    setQuotingError(null);
    clearTimeout(quoteTimer.current);

    const ngn = parseFloat(form.source_amount_display);
    if (!ngn || ngn <= 0 || !form.dest_currency) return;

    quoteTimer.current = setTimeout(async () => {
      setQuoting(true);
      try {
        const minorUnits = Math.round(ngn * 100); // NGN → kobo
        const q = await getQuote({
          source_currency: 'NGN',
          dest_currency:   form.dest_currency,
          source_amount:   minorUnits,
        });
        setQuote(q);
      } catch (err) {
        setQuotingError(err?.response?.data?.error || 'Could not fetch rate');
      } finally {
        setQuoting(false);
      }
    }, 600);

    return () => clearTimeout(quoteTimer.current);
  }, [form.source_amount_display, form.dest_currency]);

  const selectedAccount = accounts.find(a => a.id === form.sender_account_id);
  const ngnBalance      = selectedAccount?.balances?.find(b => b.currency === 'NGN');
  const enteredKobo     = Math.round((parseFloat(form.source_amount_display) || 0) * 100);
  const hasEnoughFunds  = ngnBalance ? ngnBalance.balance >= enteredKobo : true;

  async function handleSubmit() {
    setError(null);
    if (!form.sender_account_id || !form.recipient_name || !form.recipient_account_no || !form.source_amount_display) {
      setError('Please fill in all required fields.');
      return;
    }
    if (!quote) {
      setError('Please wait for the FX quote to load.');
      return;
    }
    if (!hasEnoughFunds) {
      setError('Insufficient NGN balance for this payment.');
      return;
    }

    setSubmitting(true);
    try {
      const txn = await createPayment({
        sender_account_id:    form.sender_account_id,
        recipient_name:       form.recipient_name,
        recipient_account_no: form.recipient_account_no,
        recipient_country:    form.recipient_country,
        source_currency:      'NGN',
        dest_currency:        form.dest_currency,
        source_amount:        enteredKobo,
        fx_quote_id:          quote.quote_id,
      }, uuidv4());

      navigate(`/payments/${txn.id}`);
    } catch (err) {
      setError(err?.response?.data?.error || 'Payment failed. Please try again.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div>
      <PageHeader title="New Payment" subtitle="Initiate a cross-border payment" />

      <div className="max-w-2xl mx-auto px-8 py-8 space-y-6">

        {/* Sender */}
        <div className="card p-6 space-y-4">
          <h2 className="text-sm font-semibold text-gray-300 uppercase tracking-wide">Sender</h2>

          <div>
            <label className="label">Account</label>
            <select
              className="input"
              value={form.sender_account_id}
              onChange={e => set('sender_account_id', e.target.value)}
            >
              {accounts.map(a => (
                <option key={a.id} value={a.id}>{a.owner_name}</option>
              ))}
            </select>
          </div>

          {ngnBalance && (
            <div className="flex items-center justify-between text-xs">
              <span className="text-gray-500">Available NGN balance</span>
              <span className={`font-mono font-medium ${hasEnoughFunds ? 'text-green-400' : 'text-red-400'}`}>
                {formatBalance(ngnBalance.balance, 'NGN')}
              </span>
            </div>
          )}

          <div>
            <label className="label">Amount to send (NGN)</label>
            <input
              type="number"
              min="0"
              step="0.01"
              className="input font-mono"
              placeholder="e.g. 500000"
              value={form.source_amount_display}
              onChange={e => set('source_amount_display', e.target.value)}
            />
            {!hasEnoughFunds && enteredKobo > 0 && (
              <p className="text-xs text-red-400 mt-1">Amount exceeds available balance.</p>
            )}
          </div>
        </div>

        {/* Recipient */}
        <div className="card p-6 space-y-4">
          <h2 className="text-sm font-semibold text-gray-300 uppercase tracking-wide">Recipient</h2>

          <div className="grid grid-cols-2 gap-4">
            <div className="col-span-2">
              <label className="label">Recipient name</label>
              <input className="input" placeholder="Full name or company"
                value={form.recipient_name}
                onChange={e => set('recipient_name', e.target.value)} />
            </div>
            <div className="col-span-2">
              <label className="label">Account number / IBAN</label>
              <input className="input font-mono" placeholder="e.g. GB29NWBK60161331926819"
                value={form.recipient_account_no}
                onChange={e => set('recipient_account_no', e.target.value)} />
            </div>
            <div>
              <label className="label">Country</label>
              <select className="input" value={form.recipient_country}
                onChange={e => set('recipient_country', e.target.value)}>
                {COUNTRIES.map(c => (
                  <option key={c.code} value={c.code}>{c.name}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="label">Destination currency</label>
              <select className="input" value={form.dest_currency}
                onChange={e => set('dest_currency', e.target.value)}>
                {DEST_CURRENCIES.map(c => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </select>
            </div>
          </div>
        </div>

        {/* FX Quote Preview */}
        {(quoting || quote || quotingError) && (
          <div className={`card p-5 ${quote ? 'border-brand-500/30' : ''}`}>
            <h2 className="text-sm font-semibold text-gray-300 uppercase tracking-wide mb-3">
              Exchange Rate
            </h2>
            {quoting && (
              <div className="flex items-center gap-2 text-sm text-gray-400">
                <span className="w-2 h-2 rounded-full bg-yellow-400 animate-pulse" />
                Fetching live rate…
              </div>
            )}
            {quotingError && (
              <p className="text-sm text-red-400">{quotingError}</p>
            )}
            {quote && !quoting && (
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-sm text-gray-400">Rate</span>
                  <span className="font-mono text-white">
                    1 NGN = {parseFloat(quote.rate).toFixed(6)} {quote.dest_currency}
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-sm text-gray-400">You send</span>
                  <span className="font-mono text-gray-200">
                    {(quote.source_amount / 100).toLocaleString('en-NG', { minimumFractionDigits: 2 })} NGN
                  </span>
                </div>
                <div className="flex items-center justify-between border-t border-gray-700 pt-3">
                  <span className="text-sm font-semibold text-gray-300">Recipient gets</span>
                  <span className="font-mono text-xl font-semibold text-brand-400">
                    {(quote.dest_amount / 100).toLocaleString('en-US', { minimumFractionDigits: 2 })} {quote.dest_currency}
                  </span>
                </div>
                <p className="text-xs text-gray-600">
                  Rate locked for 5 minutes · expires {new Date(quote.expires_at).toLocaleTimeString()}
                </p>
              </div>
            )}
          </div>
        )}

        {/* Error */}
        {error && (
          <div className="p-4 bg-red-900/20 border border-red-500/30 rounded-lg text-red-400 text-sm">
            {error}
          </div>
        )}

        {/* Submit */}
        <div className="flex gap-3">
          <button
            className="btn-primary flex-1 py-3"
            onClick={handleSubmit}
            disabled={submitting || quoting || !quote}
          >
            {submitting ? 'Processing…' : 'Confirm & Send Payment'}
          </button>
          <button className="btn-secondary px-6" onClick={() => navigate('/')}>
            Cancel
          </button>
        </div>
      </div>
    </div>
  );
}