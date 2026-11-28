import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { api } from './api';
import type { SessionInfo } from './types';

interface SessionContextValue {
  session: SessionInfo;
  refresh: () => Promise<void>;
}

const SessionContext = createContext<SessionContextValue>({
  session: { authenticated: false },
  refresh: async () => undefined,
});

export function SessionProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<SessionInfo>({ authenticated: false });

  const refresh = useCallback(async () => {
    try {
      setSession(await api<SessionInfo>('/api/admin/session'));
    } catch {
      setSession({ authenticated: false });
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const value = useMemo(() => ({ session, refresh }), [session, refresh]);
  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession(): SessionContextValue {
  return useContext(SessionContext);
}
