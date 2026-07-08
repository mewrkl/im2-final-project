import { useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext.jsx';
import { ApiError } from '../api/client.js';
import Field from '../components/form/Field.jsx';
import TextInput from '../components/form/TextInput.jsx';
import PasswordInput from '../components/form/PasswordInput.jsx';
import Button from '../components/Button.jsx';

export default function Login() {
  const { login } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);

  async function handleSubmit(event) {
    event.preventDefault();
    setError('');
    setPending(true);
    try {
      await login(username, password);
      // Login renders at path "*" while unauthenticated, so the attempted
      // URL is whatever the router matched here — send the user back to it
      // instead of always landing on the dashboard.
      const target = location.pathname === '/' ? '/' : location.pathname + location.search;
      navigate(target, { replace: true });
    } catch (err) {
      if (err instanceof ApiError && (err.status === 401 || err.status === 400)) {
        setError(err.message);
      } else {
        setError('Something went wrong. Please try again.');
      }
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="grid min-h-screen bg-gray-100 lg:grid-cols-2">
      <div className="hidden flex-col justify-between bg-gradient-to-br from-accent-700 to-accent-900 p-12 text-white lg:flex">
        <p className="text-xl font-bold tracking-tight">GGF Rentals</p>
        <div>
          <p className="text-3xl font-semibold leading-tight">
            Photography equipment rental, managed end to end.
          </p>
          <p className="mt-3 max-w-md text-accent-100">
            Track inventory, rentals, deposits, and maintenance for your gear in one place.
          </p>
        </div>
        <p className="text-sm text-accent-200">&copy; {new Date().getFullYear()} GGF Rentals</p>
      </div>

      <div className="flex items-center justify-center px-4 py-12">
        <div className="w-full max-w-sm rounded-lg bg-white p-8 shadow-panel">
          <div className="mb-8 text-center">
            <p className="text-xl font-bold tracking-tight text-gray-900 lg:hidden">GGF Rentals</p>
            <p className="mt-1 text-sm text-gray-500">Sign in to manage rentals, inventory, and customers.</p>
          </div>

          <form onSubmit={handleSubmit} noValidate className="flex flex-col gap-4">
            {error && (
              <div role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700 ring-1 ring-inset ring-red-600/20">
                {error}
              </div>
            )}

            <Field label="Username" required>
              <TextInput
                autoComplete="username"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                required
                disabled={pending}
              />
            </Field>

            <Field label="Password" required>
              <PasswordInput
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
                disabled={pending}
              />
            </Field>

            <Button type="submit" variant="primary" loading={pending} disabled={pending} className="mt-2 w-full">
              Sign in
            </Button>
          </form>
        </div>
      </div>
    </div>
  );
}
