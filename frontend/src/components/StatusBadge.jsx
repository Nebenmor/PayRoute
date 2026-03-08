const STYLES = {
  initiated:  'bg-blue-500/10 text-blue-400 border-blue-500/20',
  processing: 'bg-yellow-500/10 text-yellow-400 border-yellow-500/20',
  completed:  'bg-green-500/10 text-green-400 border-green-500/20',
  failed:     'bg-red-500/10 text-red-400 border-red-500/20',
  reversed:   'bg-purple-500/10 text-purple-400 border-purple-500/20',
};

export default function StatusBadge({ status }) {
  return (
    <span className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded border text-xs font-medium font-mono ${STYLES[status] || 'bg-gray-800 text-gray-400'}`}>
      <span className={`w-1.5 h-1.5 rounded-full ${
        status === 'processing' ? 'animate-pulse bg-yellow-400' : 'bg-current'
      }`} />
      {status}
    </span>
  );
}