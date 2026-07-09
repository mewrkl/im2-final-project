import { Link } from 'react-router-dom';

export default function NotFound() {
  return (
    <div className="flex flex-col items-center justify-center rounded-lg border border-gray-200 bg-white px-6 py-24 text-center shadow-card">
      <h2 className="text-lg font-semibold text-gray-900">Page not found</h2>
      <p className="mt-1 text-sm text-gray-500">The page you're looking for doesn't exist.</p>
      <Link to="/" className="mt-4 text-sm font-medium text-accent-600 hover:text-accent-700">
        ← Back to dashboard
      </Link>
    </div>
  );
}
