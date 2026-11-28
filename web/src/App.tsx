import { Box, CircularProgress, CssBaseline, ThemeProvider } from '@mui/material';
import { lazy, Suspense, useEffect, useLayoutEffect, useMemo, useState } from 'react';
import { BrowserRouter, Navigate, Outlet, Route, Routes, useLocation } from 'react-router-dom';
import type { Permission } from '../../shared/access';
import Layout from './components/Layout';
import UploadDock from './components/UploadDock';
import { ConfigProvider } from './config';
import { hasPermission, SessionProvider, useSession } from './session';
import { applyScheme, buildTheme, readThemePreference, resolveColorMode, ThemeModeContext, type ThemePreference } from './theme';
import { UploadProvider } from './upload-queue';

const BrowsePage = lazy(() => import('./pages/BrowsePage'));
const LoginPage = lazy(() => import('./pages/LoginPage'));
const JoinPage = lazy(() => import('./pages/JoinPage'));
const AccountPage = lazy(() => import('./pages/AccountPage'));
const AdminPage = lazy(() => import('./pages/AdminPage'));
const AdminUsersPage = lazy(() => import('./pages/AdminUsersPage'));
const StoragePage = lazy(() => import('./pages/StoragePage'));
const SharePage = lazy(() => import('./pages/SharePage'));
const FolderShortcutsPage = lazy(() => import('./pages/FolderShortcutsPage'));
const SharesPage = lazy(() => import('./pages/DriveActivityPage').then((module) => ({ default: module.SharesPage })));
const PublishJobsPage = lazy(() => import('./pages/DriveActivityPage').then((module) => ({ default: module.PublishJobsPage })));

function PageFallback() {
  return (
    <Box sx={{ p: 4, display: 'grid', placeItems: 'center', minHeight: 240 }}>
      <CircularProgress size={28} aria-label="正在加载页面" />
    </Box>
  );
}

function PermissionRoute({ permission, unauthorizedTo = '/' }: { permission: Permission; unauthorizedTo?: string }) {
  const { ready, session } = useSession();
  const location = useLocation();
  if (!ready)
    return (
      <Box sx={{ p: 4 }}>
        <CircularProgress size={28} aria-label="正在验证登录状态" />
      </Box>
    );
  if (!session.authenticated) {
    const next = encodeURIComponent(`${location.pathname}${location.search}`);
    return <Navigate to={`/login?next=${next}`} replace />;
  }
  return hasPermission(session, permission) ? <Outlet /> : <Navigate to={unauthorizedTo} replace />;
}

export default function App() {
  const [preference, setPreference] = useState<ThemePreference>(readThemePreference);
  const [systemDark, setSystemDark] = useState(() => window.matchMedia('(prefers-color-scheme: dark)').matches);

  useEffect(() => {
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = (event: MediaQueryListEvent) => setSystemDark(event.matches);
    media.addEventListener('change', onChange);
    return () => media.removeEventListener('change', onChange);
  }, []);

  const mode = resolveColorMode(preference, systemDark);
  const theme = useMemo(() => buildTheme(mode), [mode]);
  const themeContext = useMemo(() => ({ preference, mode, setPreference }), [preference, mode]);

  useLayoutEffect(() => {
    applyScheme(mode);
    try {
      localStorage.setItem('md-mode', preference);
    } catch {
      /* storage unavailable */
    }
  }, [mode, preference]);

  return (
    <ThemeModeContext.Provider value={themeContext}>
      <ThemeProvider theme={theme}>
        <CssBaseline />
        <ConfigProvider>
          <BrowserRouter>
            <Suspense fallback={<PageFallback />}>
              <Routes>
                <Route path="/share/:id" element={<SharePage />} />
                <Route
                  element={
                    <SessionProvider>
                      <UploadProvider>
                        <Outlet />
                        <UploadDock />
                      </UploadProvider>
                    </SessionProvider>
                  }
                >
                  <Route path="/login" element={<LoginPage />} />
                  <Route path="/join" element={<JoinPage />} />
                  <Route element={<Layout />}>
                    <Route path="/" element={<BrowsePage key="public" space="public" />} />
                    <Route path="/browse/*" element={<BrowsePage key="public" space="public" />} />
                    <Route path="/account" element={<AccountPage />} />
                    <Route element={<PermissionRoute permission="accounts:manage" unauthorizedTo="/account" />}>
                      <Route path="/admin" element={<AdminPage />} />
                      <Route path="/admin/users" element={<AdminUsersPage />} />
                    </Route>
                    <Route element={<PermissionRoute permission="storage:manage" unauthorizedTo="/account" />}>
                      <Route path="/admin/storage" element={<StoragePage />} />
                    </Route>
                    <Route element={<PermissionRoute permission="shortcuts:manage" />}>
                      <Route path="/shortcuts" element={<FolderShortcutsPage />} />
                    </Route>
                    <Route element={<PermissionRoute permission="private:read" />}>
                      <Route path="/private/*" element={<BrowsePage key="private" space="private" />} />
                    </Route>
                    <Route element={<PermissionRoute permission="shares:manage" />}>
                      <Route path="/shares" element={<SharesPage />} />
                    </Route>
                    <Route element={<PermissionRoute permission="publish:manage" />}>
                      <Route path="/publish" element={<PublishJobsPage />} />
                    </Route>
                    <Route path="*" element={<Navigate to="/" replace />} />
                  </Route>
                </Route>
              </Routes>
            </Suspense>
          </BrowserRouter>
        </ConfigProvider>
      </ThemeProvider>
    </ThemeModeContext.Provider>
  );
}
