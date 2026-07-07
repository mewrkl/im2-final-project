import { BrowserRouter, Routes, Route } from 'react-router-dom';
import { AuthProvider, useAuth } from './context/AuthContext.jsx';
import { EnumsProvider } from './context/EnumsContext.jsx';
import Layout from './components/Layout.jsx';
import RequireAdmin from './components/RequireAdmin.jsx';
import ComingSoon from './components/ComingSoon.jsx';
import Spinner from './components/Spinner.jsx';
import Login from './pages/Login.jsx';
import Dashboard from './pages/Dashboard.jsx';
import Customers from './pages/Customers.jsx';
import Categories from './pages/Categories.jsx';
import Inventory from './pages/Inventory.jsx';
import Rentals from './pages/Rentals.jsx';
import NewRental from './pages/NewRental.jsx';
import RentalDetail from './pages/RentalDetail.jsx';
import Deposits from './pages/Deposits.jsx';
import Penalties from './pages/Penalties.jsx';
import Maintenance from './pages/Maintenance.jsx';
import StaffPage from './pages/Staff.jsx';
import SettingsPage from './pages/Settings.jsx';
import NotFound from './pages/NotFound.jsx';

const OPERATION_STUBS = [{ path: 'damage', name: 'Damage' }];

const ADMIN_STUBS = [{ path: 'reports', name: 'Reports' }];

function AppRoutes() {
  const { user, loading } = useAuth();

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-gray-100">
        <Spinner size="lg" />
      </div>
    );
  }

  if (!user) {
    return (
      <Routes>
        <Route path="*" element={<Login />} />
      </Routes>
    );
  }

  return (
    <Routes>
      <Route element={<Layout />}>
        <Route index element={<Dashboard />} />
        <Route path="customers" element={<Customers />} />
        <Route path="categories" element={<Categories />} />
        <Route path="inventory" element={<Inventory />} />
        <Route path="rentals" element={<Rentals />} />
        <Route path="rentals/new" element={<NewRental />} />
        <Route path="rentals/:id" element={<RentalDetail />} />
        <Route path="deposits" element={<Deposits />} />
        <Route path="penalties" element={<Penalties />} />
        <Route path="maintenance" element={<Maintenance />} />
        <Route
          path="staff"
          element={
            <RequireAdmin>
              <StaffPage />
            </RequireAdmin>
          }
        />
        <Route
          path="settings"
          element={
            <RequireAdmin>
              <SettingsPage />
            </RequireAdmin>
          }
        />
        {OPERATION_STUBS.map(({ path, name }) => (
          <Route key={path} path={path} element={<ComingSoon moduleName={name} />} />
        ))}
        {ADMIN_STUBS.map(({ path, name }) => (
          <Route
            key={path}
            path={path}
            element={
              <RequireAdmin>
                <ComingSoon moduleName={name} />
              </RequireAdmin>
            }
          />
        ))}
        <Route path="*" element={<NotFound />} />
      </Route>
    </Routes>
  );
}

export default function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <EnumsProvider>
          <AppRoutes />
        </EnumsProvider>
      </AuthProvider>
    </BrowserRouter>
  );
}
