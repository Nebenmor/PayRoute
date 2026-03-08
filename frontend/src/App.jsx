import { BrowserRouter, Routes, Route, NavLink, useNavigate } from 'react-router-dom';
import TransactionList   from './pages/TransactionList';
import NewPayment        from './pages/NewPayment';
import TransactionDetail from './pages/TransactionDetail';

function Sidebar() {
  const linkClass = ({ isActive }) =>
    `flex items-center gap-2 px-3 py-2 rounded-md text-sm font-medium transition-colors ${
      isActive
        ? 'bg-brand-600/20 text-brand-400'
        : 'text-gray-400 hover:text-gray-100 hover:bg-gray-800'
    }`;

  return (
    <aside className="w-56 shrink-0 flex flex-col border-r border-gray-800 bg-gray-950 min-h-screen">
      {/* Logo */}
      <div className="px-5 py-5 border-b border-gray-800">
        <span className="font-mono text-brand-400 font-medium tracking-tight text-lg">
          Pay<span className="text-white">Route</span>
        </span>
        <p className="text-xs text-gray-500 mt-0.5">Operations Dashboard</p>
      </div>

      <nav className="flex-1 p-3 space-y-1">
        <NavLink to="/" end className={linkClass}>
          <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
              d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2" />
          </svg>
          Transactions
        </NavLink>
        <NavLink to="/payments/new" className={linkClass}>
          <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
              d="M12 4v16m8-8H4" />
          </svg>
          New Payment
        </NavLink>
      </nav>

      <div className="p-4 border-t border-gray-800">
        <p className="text-xs text-gray-600 font-mono">v1.0.0 · sandbox</p>
      </div>
    </aside>
  );
}

export default function App() {
  return (
    <BrowserRouter>
      <div className="flex min-h-screen bg-gray-950">
        <Sidebar />
        <main className="flex-1 overflow-auto">
          <Routes>
            <Route path="/"               element={<TransactionList />} />
            <Route path="/payments/new"   element={<NewPayment />} />
            <Route path="/payments/:id"   element={<TransactionDetail />} />
          </Routes>
        </main>
      </div>
    </BrowserRouter>
  );
}