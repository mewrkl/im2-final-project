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
    <div className="flex min-h-screen flex-col bg-gray-100">
      <header className="px-6 py-5 sm:px-8">
        <p className="text-sm font-bold tracking-tight text-gray-900">GGF Rentals</p>
      </header>

      <div className="flex flex-1 items-center justify-center px-4 pb-12">
        <div className="w-full max-w-sm">
          <h1 className="mb-8 text-center text-2xl font-bold tracking-tight text-gray-900">Log in to GGF Rentals</h1>

          <div className="rounded-lg bg-white p-8 shadow-panel">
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
    </div>
  );
}
