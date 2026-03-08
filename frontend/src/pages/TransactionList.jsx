import { useState, useEffect, useCallback } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import { getPayments } from '../api/client';
import StatusBadge from '../components/StatusBadge';
import PageHeader  from '../components/PageHeader';

const CURRENCIES = { NGN: 'kobo', USD: 'cents', GBP: 'pence', EUR: 'cents' };

function formatMinorUnits(amount, currency) {
  if (amount == null) return '—';
  const formatted = (amount / 100).toLocaleString('en-NG', {
    minimumFractionDigits: 2, maximumFractionDigits: 2,
  });
  return `${formatted} ${currency}`;
}

function formatDate(dateStr) {
  if (!dateStr) return '—';
  return new Date(dateStr).toLocaleString('en-GB', {
    day: '2-digit', month: 'short', year: 'numeric',
    hour: '2-digit', minute: '2-digit',
  });
}

const STATUSES = ['all', 'initiated', 'processing', 'completed', 'failed', 'reversed'];

export default function TransactionList() {
  const navigate = useNavigate();
  const [transactions, setTransactions] = useState([]);
  const [pagination, setPagination]     = useState({});
  const [loading, setLoading]           = useState(true);
  const [error, setError]               = useState(null);
  const [filters, setFilters]           = useState({ status: 'all', from: '', to: '', page: 1 });

  const fetchData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params = { page: filters.page, limit: 20 };
      if (filters.status !== 'all') params.status = filters.status;
      if (filters.from) params.from = filters.from;
      if (filters.to)   params.to   = filters.to;

      const data = await getPayments(params);
      setTransactions(data.data || []);
      setPagination(data.pagination || {});
    } catch (err) {
      setError('Failed to load transactions. Is the backend running?');
    } finally {
      setLoading(false);
    }
  }, [filters]);

  useEffect(() => { fetchData(); }, [fetchData]);

  // Auto-refresh every 10 seconds to pick up webhook updates
  useEffect(() => {
    const id = setInterval(fetchData, 10000);
    return () => clearInterval(id);
  }, [fetchData]);

  return (
    <div>
      <PageHeader
        title="Transactions"
        subtitle={pagination.total != null ? `${pagination.total} total` : ''}
        action={
          <Link to="/payments/new" className="btn-primary">
            + New Payment
          </Link>
        }
      />

      {/* Filters */}
      <div className="px-8 py-4 border-b border-gray-800 flex flex-wrap gap-3 items-end">
        {/* Status tabs */}
        <div className="flex gap-1 bg-gray-900 p-1 rounded-lg border border-gray-800">
          {STATUSES.map(s => (
            <button
              key={s}
              onClick={() => setFilters(f => ({ ...f, status: s, page: 1 }))}
              className={`px-3 py-1 rounded text-xs font-medium transition-colors capitalize ${
                filters.status === s
                  ? 'bg-gray-700 text-white'
                  : 'text-gray-400 hover:text-gray-200'
              }`}
            >
              {s}
            </button>
          ))}
        </div>

        {/* Date range */}
        <div className="flex items-center gap-2 ml-auto">
          <div>
            <label className="label">From</label>
            <input type="date" className="input w-36" value={filters.from}
              onChange={e => setFilters(f => ({ ...f, from: e.target.value, page: 1 }))} />
          </div>
          <div>
            <label className="label">To</label>
            <input type="date" className="input w-36" value={filters.to}
              onChange={e => setFilters(f => ({ ...f, to: e.target.value, page: 1 }))} />
          </div>
          <button onClick={fetchData} className="btn-secondary mt-4">Refresh</button>
        </div>
      </div>

      {/* Table */}
      <div className="overflow-x-auto">
        {error && (
          <div className="mx-8 mt-6 p-4 bg-red-900/20 border border-red-500/30 rounded-lg text-red-400 text-sm">
            {error}
          </div>
        )}

        {loading && !transactions.length ? (
          <div className="flex items-center justify-center h-64 text-gray-500 text-sm">
            Loading transactions…
          </div>
        ) : !transactions.length ? (
          <div className="flex flex-col items-center justify-center h-64 text-gray-500 gap-2">
            <span className="text-3xl">📭</span>
            <span className="text-sm">No transactions found</span>
          </div>
        ) : (
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-gray-800 text-xs text-gray-500 uppercase tracking-wider">
                <th className="text-left px-8 py-3 font-medium">Reference</th>
                <th className="text-left px-4 py-3 font-medium">Sender</th>
                <th className="text-left px-4 py-3 font-medium">Recipient</th>
                <th className="text-right px-4 py-3 font-medium">Source Amount</th>
                <th className="text-right px-4 py-3 font-medium">Dest Amount</th>
                <th className="text-right px-4 py-3 font-medium">FX Rate</th>
                <th className="text-center px-4 py-3 font-medium">Status</th>
                <th className="text-left px-4 py-3 font-medium">Created</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-800/50">
              {transactions.map(txn => (
                <tr
                  key={txn.id}
                  onClick={() => navigate(`/payments/${txn.id}`)}
                  className="hover:bg-gray-900/60 cursor-pointer transition-colors"
                >
                  <td className="px-8 py-3">
                    <span className="font-mono text-xs text-brand-400">{txn.reference}</span>
                  </td>
                  <td className="px-4 py-3 text-gray-300">{txn.sender_name || '—'}</td>
                  <td className="px-4 py-3 text-gray-300">{txn.recipient?.name || '—'}</td>
                  <td className="px-4 py-3 text-right font-mono text-gray-200">
                    {formatMinorUnits(txn.amount?.source, txn.amount?.source_currency)}
                  </td>
                  <td className="px-4 py-3 text-right font-mono text-gray-200">
                    {formatMinorUnits(txn.amount?.dest, txn.amount?.dest_currency)}
                  </td>
                  <td className="px-4 py-3 text-right font-mono text-gray-400 text-xs">
                    {txn.amount?.fx_rate ? parseFloat(txn.amount.fx_rate).toFixed(6) : '—'}
                  </td>
                  <td className="px-4 py-3 text-center">
                    <StatusBadge status={txn.status} />
                  </td>
                  <td className="px-4 py-3 text-gray-500 text-xs">{formatDate(txn.created_at)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {/* Pagination */}
      {pagination.pages > 1 && (
        <div className="flex items-center justify-between px-8 py-4 border-t border-gray-800">
          <span className="text-xs text-gray-500">
            Page {pagination.page} of {pagination.pages}
          </span>
          <div className="flex gap-2">
            <button
              className="btn-secondary"
              disabled={filters.page <= 1}
              onClick={() => setFilters(f => ({ ...f, page: f.page - 1 }))}
            >
              ← Previous
            </button>
            <button
              className="btn-secondary"
              disabled={filters.page >= pagination.pages}
              onClick={() => setFilters(f => ({ ...f, page: f.page + 1 }))}
            >
              Next →
            </button>
          </div>
        </div>
      )}
    </div>
  );
}