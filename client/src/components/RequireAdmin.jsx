import { useAuth } from '../context/AuthContext.jsx';
import Forbidden from './Forbidden.jsx';

// Client-side gating is COSMETIC ONLY — it improves the demo/UX by hiding
// admin routes from non-admins, but the real enforcement is the server's
// requireAdmin middleware. Never rely on this for security.
export default function RequireAdmin({ children }) {
  const { user } = useAuth();
  if (user?.role !== 'Administrator') {
    return <Forbidden />;
  }
  return children;
}
