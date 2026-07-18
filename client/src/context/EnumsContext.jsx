import { createContext, useContext, useEffect, useState } from 'react';
import { getEnums } from '../api/enums.js';
import { useAuth } from './AuthContext.jsx';
import { useToast } from './ToastContext.jsx';

// Exported (in addition to the hook) so tests can supply a fixed value via
// <EnumsContext.Provider value={...}> without wiring a real auth session.
export const EnumsContext = createContext(null);

// Backoff schedule for a failed /api/enums fetch: 1s, 2s, 4s, 8s, then every
// 10s until it succeeds or the session ends. Never give up silently (a
// permanently-null enums value disables every enum-driven <Select> for the
// rest of the tab's life).
const BACKOFF_SCHEDULE_MS = [1000, 2000, 4000, 8000];
const BACKOFF_CAP_MS = 10000;

export function EnumsProvider({ children }) {
  const { user } = useAuth();
  const { showToast } = useToast();
  const [enums, setEnums] = useState(null);

  useEffect(() => {
    // GET /api/enums requires auth — only fetch once a session exists,
    // and refetch (once) whenever a new session starts.
    if (!user) {
      setEnums(null);
      return;
    }
    let cancelled = false;
    let timeoutId = null;
    let attempt = 0;

    const load = () => {
      getEnums()
        .then((data) => {
          if (cancelled) return;
          setEnums(data);
        })
        .catch(() => {
          if (cancelled) return;
          setEnums(null);
          // Only the first failure of a streak gets a toast — a retry every
          // few seconds shouldn't spam the user with one alert per attempt.
          if (attempt === 0) {
            showToast("Couldn't load form options — retrying…", { variant: 'error' });
          }
          const delay = BACKOFF_SCHEDULE_MS[attempt] ?? BACKOFF_CAP_MS;
          attempt += 1;
          timeoutId = setTimeout(load, delay);
        });
    };

    load();

    return () => {
      cancelled = true;
      // Logout (or a new session starting) must cancel any pending retry.
      if (timeoutId) clearTimeout(timeoutId);
    };
  }, [user, showToast]);

  return <EnumsContext.Provider value={enums}>{children}</EnumsContext.Provider>;
}

// Returns null while loading / unauthenticated / retrying after a failure —
// consumers must handle it (disabled controls, no fallback literals; ADR-0004).
export function useEnums() {
  return useContext(EnumsContext);
}
