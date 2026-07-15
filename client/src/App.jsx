import { BrowserRouter, Routes, Route } from 'react-router-dom';
import { AuthProvider, useAuth } from './context/AuthContext.jsx';
import { EnumsProvider } from './context/EnumsContext.jsx';
import { ToastProvider } from './context/ToastContext.jsx';
import Layout from './components/Layout.jsx';
import RequireAdmin from './components/RequireAdmin.jsx';
import Spinner from './components/Spinner.jsx';
import ErrorBoundary from './components/ErrorBoundary.jsx';
import Login from './pages/Login.jsx';
import Dashboard from './pages/Dashboard.jsx';
import Customers from './pages/Customers.jsx';
import CustomerDetail from './pages/CustomerDetail.jsx';
import Categories from './pages/Categories.jsx';
import Inventory from './pages/Inventory.jsx';
import Rentals from './pages/Rentals.jsx';
import NewRental from './pages/NewRental.jsx';
import RentalDetail from './pages/RentalDetail.jsx';
import RentalSettle from './pages/RentalSettle.jsx';
import Deposits from './pages/Deposits.jsx';
import Penalties from './pages/Penalties.jsx';
import Maintenance from './pages/Maintenance.jsx';
import Reports from './pages/Reports.jsx';
import StaffPage from './pages/Staff.jsx';
import SettingsPage from './pages/Settings.jsx';
import Receipt from './pages/Receipt.jsx';
import LabelSheet from './pages/LabelSheet.jsx';
import NotFound from './pages/NotFound.jsx';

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
      {/* Print pages render standalone (no sidebar/app shell) — siblings of
          the Layout-wrapped route tree, still inside the auth boundary. */}
      <Route path="rentals/:id/receipt" element={<Receipt />} />
      <Route path="inventory/labels" element={<LabelSheet />} />
      <Route element={<Layout />}>
        <Route index element={<Dashboard />} />
        <Route path="customers" element={<Customers />} />
        <Route path="customers/:id" element={<CustomerDetail />} />
        <Route path="categories" element={<Categories />} />
        <Route path="inventory" element={<Inventory />} />
        <Route path="rentals" element={<Rentals />} />
        <Route path="rentals/new" element={<NewRental />} />
        <Route path="rentals/:id" element={<RentalDetail />} />
        <Route path="rentals/:id/settle" element={<RentalSettle />} />
        <Route path="deposits" element={<Deposits />} />
        <Route path="penalties" element={<Penalties />} />
        <Route path="maintenance" element={<Maintenance />} />
        <Route
          path="reports"
          element={
            <RequireAdmin>
              <Reports />
            </RequireAdmin>
          }
        />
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
          <ToastProvider>
            <ErrorBoundary>
              <AppRoutes />
            </ErrorBoundary>
          </ToastProvider>
        </EnumsProvider>
      </AuthProvider>
    </BrowserRouter>
  );
}
