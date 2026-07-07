import { useAuth } from '../context/AuthContext.jsx';

export default function Dashboard() {
  const { user } = useAuth();

  return (
    <div className="rounded-lg border border-gray-200 bg-white p-8 shadow-card">
      <p className="text-sm font-medium text-accent-600">Welcome back</p>
      <h2 className="mt-1 text-2xl font-bold text-gray-900">{user?.full_name}</h2>
      <p className="mt-1 text-sm text-gray-500">{user?.role} at GGF Rentals</p>
      <p className="mt-6 max-w-xl text-sm text-gray-500">
        GGF Rentals keeps your photography equipment, customers, and rentals in one place. Use the
        sidebar to get started.
      </p>
    </div>
  );
}
