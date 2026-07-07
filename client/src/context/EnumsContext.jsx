import { createContext, useContext, useEffect, useState } from 'react';
import { getEnums } from '../api/enums.js';
import { useAuth } from './AuthContext.jsx';

// Exported (in addition to the hook) so tests can supply a fixed value via
// <EnumsContext.Provider value={...}> without wiring a real auth session.
export const EnumsContext = createContext(null);

export function EnumsProvider({ children }) {
  const { user } = useAuth();
  const [enums, setEnums] = useState(null);

  useEffect(() => {
    // GET /api/enums requires auth (F2) — only fetch once a session exists,
    // and refetch (once) whenever a new session starts.
    if (!user) {
      setEnums(null);
      return;
    }
    let cancelled = false;
    getEnums()
      .then((data) => {
        if (!cancelled) setEnums(data);
      })
      .catch(() => {
        if (!cancelled) setEnums(null);
      });
    return () => {
      cancelled = true;
    };
  }, [user]);

  return <EnumsContext.Provider value={enums}>{children}</EnumsContext.Provider>;
}

// Returns null while loading / unauthenticated — consumers must handle it
// (disabled controls, no fallback literals; ADR-0004).
export function useEnums() {
  return useContext(EnumsContext);
}
