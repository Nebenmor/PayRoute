import { useState, useEffect } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { getPayment } from '../api/client';
import StatusBadge from '../components/StatusBadge';
import PageHeader  from '../components/PageHeader';

function formatMinorUnits(amount, currency) {
  if (amount == null) return '—';
  return `${(amount / 100).toLocaleString('en-NG', { minimumFractionDigits: 2 })} ${currency}`;
}

function formatDate(d) {
  if (!d) return '—';
  return new Date(d).toLocaleString('en-GB', {
    day: '2-digit', month: 'short', year: 'numeric',
    hour: '2-digit', minute: '2-digit', second: '2-digit',
  });
}

function InfoRow({ label, value, mono }) {
  return (
    <div className="flex items-start justify-between py-2.5 border-b border-gray-800 last:border-0 gap-4">
      <span className="text-xs text-gray-500 uppercase tracking-wide shrink-0">{label}</span>
      <span className={`text-sm text-right ${mono ? 'font-mono text-gray-200' : 'text-gray-300'}`}>{value ?? '—'}</span>
    </div>
  );
}

export default function TransactionDetail() {
  const { id }    = useParams();
  const navigate  = useNavigate();
  const [txn, setTxn]       = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError]     = useState(null);

  useEffect(() => {
    setLoading(true);
    getPayment(id)
      .then(data => { setTxn(data); setLoading(false); })
      .catch(() => { setError('Transaction not found.'); setLoading(false); });
  }, [id]);

  // Poll for status updates if still processing
  useEffect(() => {
    if (!txn || txn.status !== 'processing') return;
    const id_ = setInterval(() => {
      getPayment(id).then(setTxn).catch(() => {});
    }, 5000);
    return () => clearInterval(id_);
  }, [txn?.status, id]);

  if (loading) return (
    <div className="flex items-center justify-center h-64 text-gray-500 text-sm">Loading…</div>
  );
  if (error) return (
    <div className="p-8 text-red-400 text-sm">{error}</div>
  );

  const timeline = txn.timeline || [];
  const entries  = txn.ledger_entries || [];

  return (
    <div>
      <PageHeader
        title={txn.reference}
        subtitle="Transaction detail"
        action={
          <button onClick={() => navigate('/')} className="btn-secondary">← Back</button>
        }
      />

      <div className="max-w-4xl mx-auto px-8 py-8 grid grid-cols-1 lg:grid-cols-2 gap-6">

        {/* Status + Summary */}
        <div className="card p-6 space-y-1">
          <div className="flex items-center justify-between mb-4">
            <h2 className="text-sm font-semibold text-gray-300 uppercase tracking-wide">Summary</h2>
            <StatusBadge status={txn.status} />
          </div>
          <InfoRow label="Reference"         value={txn.reference} mono />
          <InfoRow label="Provider ref"      value={txn.provider_reference} mono />
          <InfoRow label="Sender"            value={txn.sender_name || txn.sender_account_id} />
          <InfoRow label="Recipient"         value={txn.recipient?.name} />
          <InfoRow label="Country"           value={txn.recipient?.country} />
          <InfoRow label="Account"           value={txn.recipient?.account_no} mono />
          <InfoRow label="Source amount"     value={formatMinorUnits(txn.amount?.source, txn.amount?.source_currency)} mono />
          <InfoRow label="Dest amount"       value={formatMinorUnits(txn.amount?.dest, txn.amount?.dest_currency)} mono />
          <InfoRow label="FX rate"           value={txn.amount?.fx_rate ? parseFloat(txn.amount.fx_rate).toFixed(8) : '—'} mono />
          <InfoRow label="Created"           value={formatDate(txn.created_at)} />
          {txn.completed_at && <InfoRow label="Completed"  value={formatDate(txn.completed_at)} />}
          {txn.failed_at    && <InfoRow label="Failed"     value={formatDate(txn.failed_at)} />}
        </div>

        {/* Timeline */}
        <div className="card p-6">
          <h2 className="text-sm font-semibold text-gray-300 uppercase tracking-wide mb-4">Timeline</h2>
          {timeline.length === 0 ? (
            <p className="text-sm text-gray-500">No timeline data.</p>
          ) : (
            <ol className="relative border-l border-gray-700 space-y-5 ml-2">
              {timeline.map((event, i) => (
                <li key={event.id} className="ml-5">
                  <span className={`absolute -left-1.5 mt-1 w-3 h-3 rounded-full border-2 border-gray-900 ${
                    i === timeline.length - 1 ? 'bg-brand-500' : 'bg-gray-600'
                  }`} />
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-2">
                        {event.from_status && (
                          <>
                            <StatusBadge status={event.from_status} />
                            <span className="text-gray-600 text-xs">→</span>
                          </>
                        )}
                        <StatusBadge status={event.to_status} />
                      </div>
                      {event.reason && (
                        <p className="text-xs text-gray-500 mt-1">{event.reason}</p>
                      )}
                    </div>
                    <span className="text-xs text-gray-600 shrink-0 font-mono">
                      {formatDate(event.created_at)}
                    </span>
                  </div>
                </li>
              ))}
            </ol>
          )}
        </div>

        {/* Ledger Entries */}
        <div className="card p-6 lg:col-span-2">
          <h2 className="text-sm font-semibold text-gray-300 uppercase tracking-wide mb-4">
            Ledger Entries
            <span className="ml-2 text-xs text-gray-600 font-normal normal-case">double-entry bookkeeping</span>
          </h2>
          {entries.length === 0 ? (
            <p className="text-sm text-gray-500">No ledger entries yet.</p>
          ) : (
            <table className="w-full text-xs">
              <thead>
                <tr className="text-gray-500 uppercase tracking-wide border-b border-gray-800">
                  <th className="text-left py-2 font-medium">Account</th>
                  <th className="text-left py-2 font-medium">Currency</th>
                  <th className="text-center py-2 font-medium">Type</th>
                  <th className="text-right py-2 font-medium">Amount</th>
                  <th className="text-right py-2 font-medium">Balance Before</th>
                  <th className="text-right py-2 font-medium">Balance After</th>
                  <th className="text-left py-2 font-medium">Description</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-800/50">
                {entries.map(e => (
                  <tr key={e.id}>
                    <td className="py-2 font-mono text-gray-400 truncate max-w-[8rem]">{e.owner_name || e.account_id}</td>
                    <td className="py-2 font-mono text-gray-400">{e.currency_code}</td>
                    <td className="py-2 text-center">
                      <span className={`px-2 py-0.5 rounded text-xs font-medium ${
                        e.entry_type === 'credit'
                          ? 'bg-green-500/10 text-green-400'
                          : 'bg-red-500/10 text-red-400'
                      }`}>
                        {e.entry_type}
                      </span>
                    </td>
                    <td className="py-2 text-right font-mono text-gray-200">
                      {(e.amount / 100).toLocaleString('en-NG', { minimumFractionDigits: 2 })}
                    </td>
                    <td className="py-2 text-right font-mono text-gray-500">
                      {(e.balance_before / 100).toLocaleString('en-NG', { minimumFractionDigits: 2 })}
                    </td>
                    <td className="py-2 text-right font-mono text-gray-400">
                      {(e.balance_after / 100).toLocaleString('en-NG', { minimumFractionDigits: 2 })}
                    </td>
                    <td className="py-2 text-gray-500 pl-3">{e.description}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </div>
  );
}