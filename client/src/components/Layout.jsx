import { NavLink, Outlet, useLocation } from 'react-router-dom';
import { useAuth } from '../context/AuthContext.jsx';
import StatusBadge from './StatusBadge.jsx';
import Button from './Button.jsx';

const OPERATIONS_LINKS = [
  { to: '/', label: 'Dashboard', end: true },
  { to: '/customers', label: 'Customers' },
  { to: '/inventory', label: 'Inventory' },
  { to: '/categories', label: 'Categories' },
  { to: '/rentals', label: 'Rentals' },
  { to: '/deposits', label: 'Deposits' },
  { to: '/penalties', label: 'Penalties' },
  { to: '/maintenance', label: 'Maintenance' },
  { to: '/damage', label: 'Damage' },
];

const ADMIN_LINKS = [
  { to: '/reports', label: 'Reports' },
  { to: '/staff', label: 'Staff' },
  { to: '/settings', label: 'Settings' },
];

const ALL_LINKS = [...OPERATIONS_LINKS, ...ADMIN_LINKS];

function navLinkClass({ isActive }) {
  return `flex items-center rounded-md px-3 py-2 text-sm font-medium transition-colors ${
    isActive
      ? 'bg-accent-600 text-white shadow-card'
      : 'text-gray-600 hover:bg-gray-100 hover:text-gray-900'
  }`;
}

function useCurrentPageTitle() {
  const location = useLocation();
  const match = ALL_LINKS.find((link) =>
    link.end ? location.pathname === link.to : location.pathname.startsWith(link.to),
  );
  return match ? match.label : 'Not found';
}

export default function Layout() {
  const { user, logout } = useAuth();
  const pageTitle = useCurrentPageTitle();
  const isAdmin = user?.role === 'Administrator';

  return (
    <div className="flex min-h-screen bg-gray-100">
      <aside className="flex w-64 shrink-0 flex-col border-r border-gray-200 bg-white">
        <div className="border-b border-gray-100 px-6 py-5">
          <p className="text-lg font-bold tracking-tight text-gray-900">GGF Rentals</p>
          <p className="text-xs text-gray-500">Photography equipment rental management</p>
        </div>

        <nav className="flex-1 space-y-6 overflow-y-auto px-3 py-5">
          <div>
            <p className="px-3 pb-2 text-xs font-semibold uppercase tracking-wide text-gray-400">
              Operations
            </p>
            <div className="space-y-1">
              {OPERATIONS_LINKS.map((link) => (
                <NavLink key={link.to} to={link.to} end={link.end} className={navLinkClass}>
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
                  <NavLink key={link.to} to={link.to} className={navLinkClass}>
                    {link.label}
                  </NavLink>
                ))}
              </div>
            </div>
          )}
        </nav>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-16 shrink-0 items-center justify-between border-b border-gray-200 bg-white px-6">
          <h1 className="text-base font-semibold text-gray-900">{pageTitle}</h1>
          <div className="flex items-center gap-4">
            <div className="flex items-center gap-2">
              <span className="text-sm font-medium text-gray-700">{user?.full_name}</span>
              <StatusBadge value={user?.role} kind="role" />
            </div>
            <Button variant="secondary" onClick={logout}>
              Logout
            </Button>
          </div>
        </header>

        <main className="min-w-0 flex-1 overflow-y-auto p-6">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
