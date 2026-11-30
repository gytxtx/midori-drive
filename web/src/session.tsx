import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type { Permission } from '../../shared/access';
import { accountApi } from './api';
import type { SessionInfo } from './types';

export function hasPermission(session: SessionInfo, permission: Permission): boolean {
  return session.authenticated && session.permissions?.includes(permission) === true;
}

const signedOut = { authenticated: false } satisfies SessionInfo;
const logoutSignal = 'md-logout';
export const privateUploadPrefix = 'md-private-upload:';

function clearStoredUploads() {
  for (const storage of [sessionStorage, localStorage]) {
    try {
      for (const key of Object.keys(storage)) {
        if (key.startsWith(privateUploadPrefix) || key.startsWith('md-upload:')) storage.removeItem(key);
      }
    } catch {
      // Browser storage can be disabled.
    }
  }
}

export function announceLogout() {
  window.dispatchEvent(new Event('md-session-expired'));
  try {
    localStorage.setItem(logoutSignal, crypto.randomUUID());
  } catch {
    // Other tabs check the session on focus.
  }
}

interface SessionContextValue {
  session: SessionInfo;
  ready: boolean;
  accountDisabled: boolean;
  refresh: () => Promise<void>;
}

const SessionContext = createContext<SessionContextValue>({
  session: signedOut,
  ready: false,
  accountDisabled: false,
  refresh: async () => undefined,
});

export function SessionProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<SessionInfo>(signedOut);
  const [ready, setReady] = useState(false);
  const [accountDisabled, setAccountDisabled] = useState(false);
  const revision = useRef(0);
  const clear = useCallback(() => {
    revision.current += 1;
    clearStoredUploads();
    setSession(signedOut);
    setReady(true);
  }, []);

  const refresh = useCallback(async () => {
    const request = ++revision.current;
    try {
      const current = await accountApi.current();
      if (request !== revision.current) return;
      if (!current.authenticated) clearStoredUploads();
      setAccountDisabled(current.accountDisabled === true);
      setSession(current);
    } catch {
      if (request === revision.current) setSession(signedOut);
    } finally {
      if (request === revision.current) setReady(true);
    }
  }, []);

  useEffect(() => {
    const onFocus = () => void refresh();
    const onStorage = (event: StorageEvent) => {
      if (event.key === logoutSignal) void refresh();
    };
    const onAccountDisabled = () => {
      setAccountDisabled(true);
      // Same teardown as an expired login: drops private uploads and signs out other tabs.
      announceLogout();
    };
    void refresh();
    window.addEventListener('focus', onFocus);
    window.addEventListener('storage', onStorage);
    window.addEventListener('md-session-expired', clear);
    window.addEventListener('md-account-disabled', onAccountDisabled);
    return () => {
      revision.current += 1;
      window.removeEventListener('focus', onFocus);
      window.removeEventListener('storage', onStorage);
      window.removeEventListener('md-session-expired', clear);
      window.removeEventListener('md-account-disabled', onAccountDisabled);
    };
  }, [clear, refresh]);

  useEffect(() => {
    if (!session.expiresAt) return;
    const timer = window.setTimeout(clear, Math.max(0, session.expiresAt - Date.now()));
    return () => window.clearTimeout(timer);
  }, [clear, session.expiresAt]);

  const value = useMemo(() => ({ session, ready, accountDisabled, refresh }), [session, ready, accountDisabled, refresh]);
  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession(): SessionContextValue {
  return useContext(SessionContext);
}
