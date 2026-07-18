import { useState } from 'react';
import { NavLink, Outlet, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext.jsx';
import StatusBadge from './StatusBadge.jsx';
import Button from './Button.jsx';
import ChangePasswordModal from './ChangePasswordModal.jsx';
import ScannerModal from './ScannerModal.jsx';
import TermsModal from './TermsModal.jsx';
import { QrIcon } from './icons.jsx';

const OPERATIONS_LINKS = [
  { to: '/', label: 'Dashboard', end: true },
  { to: '/customers', label: 'Customers' },
  { to: '/inventory', label: 'Inventory' },
  { to: '/categories', label: 'Categories' },
  { to: '/rentals', label: 'Rentals' },
  { to: '/deposits', label: 'Deposits' },
  { to: '/penalties', label: 'Penalties' },
  { to: '/maintenance', label: 'Maintenance' },
];

const ADMIN_LINKS = [
  { to: '/reports', label: 'Reports' },
  { to: '/staff', label: 'Staff' },
  { to: '/settings', label: 'Settings' },
];

function navLinkClass({ isActive }) {
  return `flex items-center rounded-md px-3 py-2 text-sm font-medium transition-colors ${
    isActive
      ? 'bg-accent-600 text-white shadow-card'
      : 'text-gray-600 hover:bg-gray-100 hover:text-gray-900'
  }`;
}

export default function Layout() {
  const navigate = useNavigate();
  const { user, logout } = useAuth();
  const isAdmin = user?.role === 'Administrator';
  // Sidebar is a fixed off-canvas drawer below `lg`, static in-flow above it.
  // Closed by default on mobile; a link click or the backdrop closes it again
  // so navigating never leaves the drawer open over the next page.
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [passwordModalOpen, setPasswordModalOpen] = useState(false);
  const [scannerOpen, setScannerOpen] = useState(false);
  const [termsModalOpen, setTermsModalOpen] = useState(false);

  function closeSidebar() {
    setSidebarOpen(false);
  }

  // Global "scan unit" lookup: any unit's status is fine here (it's a
  // lookup, not a checkout) — jump to Inventory pre-filtered to the
  // scanned serial. Inventory reads ?search= from the URL on mount/change.
  function handleGlobalScan(unit) {
    closeSidebar();
    setScannerOpen(false);
    navigate(`/inventory?search=${encodeURIComponent(unit.serial_number)}`);
  }

  return (
    <div className="flex min-h-screen bg-gray-100 lg:h-screen lg:overflow-hidden">
      {sidebarOpen && (
        <div
          className="fixed inset-0 z-40 bg-gray-900/50 lg:hidden"
          onClick={closeSidebar}
          aria-hidden="true"
        />
      )}

      <aside
        className={`no-print fixed inset-y-0 left-0 z-40 flex w-64 shrink-0 transform flex-col border-r border-gray-200 bg-white transition-transform duration-200 ease-out motion-reduce:transition-none lg:sticky lg:top-0 lg:h-screen lg:translate-x-0 ${
          sidebarOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div className="border-b border-gray-100 px-6 py-5">
          <p className="text-lg font-bold tracking-tight text-gray-900">GGF Rentals</p>
        </div>

        <nav className="flex-1 space-y-6 overflow-y-auto px-3 py-5">
          <div>
            <p className="px-3 pb-2 text-xs font-semibold uppercase tracking-wide text-gray-400">
              Operations
            </p>
            <div className="space-y-1">
              {OPERATIONS_LINKS.map((link) => (
                <NavLink key={link.to} to={link.to} end={link.end} className={navLinkClass} onClick={closeSidebar}>
                  {link.label}
                </NavLink>
              ))}
            </div>
          </div>

          {/* Administration nav is cosmetic gating only — the real
              enforcement is the server's requireAdmin middleware. */}
          {isAdmin && (
            <div>
              <p className="px-3 pb-2 text-xs font-semibold uppercase tracking-wide text-gray-400">
                Administration
              </p>
              <div className="space-y-1">
                {ADMIN_LINKS.map((link) => (
                  <NavLink key={link.to} to={link.to} className={navLinkClass} onClick={closeSidebar}>
                    {link.label}
                  </NavLink>
                ))}
              </div>
            </div>
          )}
        </nav>

        {/* Pinned account footer — reachable by both roles (Change password
            is never gated behind admin-only Settings). Separated from nav by
            a border so it reads as a distinct region, not another nav item. */}
        <div className="shrink-0 border-t border-gray-200 px-3 py-4">
          <div className="flex min-w-0 items-center gap-2 px-3 pb-3">
            <span className="min-w-0 truncate text-sm font-medium text-gray-700" title={user?.full_name}>
              {user?.full_name}
            </span>
            <StatusBadge value={user?.role} kind="role" />
          </div>
          <div className="space-y-1">
            {/* QR scan-unit lookup temporarily hidden from the UI (kept in
                source — ScannerModal.jsx and the by-serial API are unchanged). */}
            <Button
              variant="ghost"
              className="w-full justify-start px-3 py-2 text-xs"
              onClick={() => {
                closeSidebar();
                setTermsModalOpen(true);
              }}
            >
              Terms & policies
            </Button>
            <Button
              variant="ghost"
              className="w-full justify-start px-3 py-2 text-xs"
              onClick={() => setPasswordModalOpen(true)}
            >
              Change password
            </Button>
            <Button
              variant="ghost"
              className="w-full justify-start px-3 py-2 text-xs text-gray-500 hover:text-red-600"
              onClick={logout}
            >
              Logout
            </Button>
          </div>
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="no-print flex h-14 shrink-0 items-center border-b border-gray-200 bg-white px-4 lg:hidden">
          <button
            type="button"
            onClick={() => setSidebarOpen(true)}
            aria-label="Open navigation menu"
            className="-ml-1 rounded-md p-2 text-gray-600 hover:bg-gray-100"
          >
            <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" className="h-5 w-5">
              <path d="M4 6h16M4 12h16M4 18h16" />
            </svg>
          </button>
        </header>

        <main className="min-w-0 flex-1 overflow-y-auto p-4 sm:p-6">
          <Outlet />
        </main>
      </div>

      <ChangePasswordModal open={passwordModalOpen} onClose={() => setPasswordModalOpen(false)} />
      <TermsModal open={termsModalOpen} onClose={() => setTermsModalOpen(false)} initialTab="penalties" />
    </div>
  );
}
