import FolderOutlinedIcon from '@mui/icons-material/FolderOutlined';
import FolderRoundedIcon from '@mui/icons-material/FolderRounded';
import LockOutlinedIcon from '@mui/icons-material/LockOutlined';
import LockRoundedIcon from '@mui/icons-material/LockRounded';
import PersonOutlineRoundedIcon from '@mui/icons-material/PersonOutlineRounded';
import PersonRoundedIcon from '@mui/icons-material/PersonRounded';
import { BottomNavigation, BottomNavigationAction, Box, Drawer } from '@mui/material';
import { type ReactNode, Suspense, useEffect, useState } from 'react';
import { Outlet, Link as RouterLink, useLocation, useNavigate } from 'react-router-dom';
import { api } from '../api';
import { hasPermission, useSession } from '../session';
import { mdLayer, mdMobileNavOffset, mdRadius, mdSafeArea, mdSurface, motionAllowed } from '../theme';
import type { Stats } from '../types';
import { driveApi } from '../util';
import Sidebar from './Sidebar';
import TopBar from './TopBar';
import LoadingState from './ui/LoadingState';

const TOTAL_CACHE_KEY = 'md-total-stats';
const TOTAL_TTL = 10 * 60 * 1000;

function readCachedTotal(): Stats | null {
  try {
    const raw = sessionStorage.getItem(TOTAL_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { at: number; stats: Stats };
    if (!parsed?.stats || Date.now() - parsed.at > TOTAL_TTL) return null;
    return parsed.stats;
  } catch {
    return null;
  }
}

function bottomSx(active: boolean) {
  return {
    flex: 1,
    minWidth: 0,
    maxWidth: 'none',
    minHeight: 64,
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 0.5,
    pt: 1.25,
    pb: 1.5,
    color: active ? 'var(--md-sys-color-on-surface)' : 'var(--md-sys-color-on-surface-variant)',
    textDecoration: 'none',
    '& .MuiBottomNavigationAction-label, & .MuiBottomNavigationAction-label.Mui-selected': {
      fontSize: 12,
      fontWeight: active ? 700 : 500,
    },
    '&:hover .md-bottom-indicator': {
      bgcolor: active
        ? 'color-mix(in srgb, var(--md-sys-color-on-secondary-container) 8%, var(--md-sys-color-secondary-container))'
        : 'color-mix(in srgb, var(--md-sys-color-on-surface) 8%, transparent)',
    },
    '&:focus-visible': {
      outline: '2px solid var(--md-sys-color-primary)',
      outlineOffset: -2,
    },
  } as const;
}

function BottomIcon({ active, children }: { active: boolean; children: ReactNode }) {
  return (
    <Box
      className="md-bottom-indicator"
      sx={{
        height: 32,
        minWidth: 64,
        px: 2.5,
        borderRadius: 999,
        display: 'grid',
        placeItems: 'center',
        bgcolor: active ? 'var(--md-sys-color-secondary-container)' : 'transparent',
        color: active ? 'var(--md-sys-color-on-secondary-container)' : 'inherit',
        [motionAllowed]: {
          transition:
            'background-color var(--md-sys-motion-duration-short3) var(--md-sys-motion-easing-standard), color var(--md-sys-motion-duration-short3) var(--md-sys-motion-easing-standard)',
        },
      }}
    >
      {children}
    </Box>
  );
}

/** Global application shell: sticky desktop sidebar, top search/account bar, and mobile bottom nav. */
export default function Layout() {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const { session } = useSession();
  const onPrivate = pathname === '/private' || pathname.startsWith('/private/');
  const onAccount = pathname === '/account' || pathname.startsWith('/admin');
  const onFiles = pathname === '/' || pathname.startsWith('/browse');
  const [navOpen, setNavOpen] = useState(false);
  const [total, setTotal] = useState<Stats | null>(readCachedTotal);
  const [privateTotal, setPrivateTotal] = useState<Stats | null>(null);

  useEffect(() => {
    if (session.authenticated && session.mustChangePassword && pathname !== '/account') {
      navigate('/account?force=1', { replace: true });
    }
  }, [session.authenticated, session.mustChangePassword, pathname, navigate]);

  // Server-side fallback for sessions that still carry a stale
  // `mustChangePassword` value in the client cache.
  useEffect(() => {
    const onPasswordChangeRequired = () => navigate('/account?force=1', { replace: true });
    window.addEventListener('md-password-change-required', onPasswordChangeRequired);
    return () => window.removeEventListener('md-password-change-required', onPasswordChangeRequired);
  }, [navigate]);

  useEffect(() => {
    let cancelled = false;

    const loadPublic = (fresh = false) => {
      api<Stats>(`${driveApi('public', 'statistics')}?path=&fresh=${fresh ? '1' : '0'}`)
        .then((stats) => {
          if (cancelled) return;
          setTotal(stats);
          try {
            sessionStorage.setItem(TOTAL_CACHE_KEY, JSON.stringify({ at: Date.now(), stats }));
          } catch {
            /* storage unavailable */
          }
        })
        .catch(() => undefined);
    };
    const loadPrivate = () => {
      if (!session.authenticated) {
        setPrivateTotal(null);
        return;
      }
      api<Stats>(`${driveApi('private', 'statistics')}?path=`)
        .then((stats) => {
          if (!cancelled) setPrivateTotal(stats);
        })
        .catch(() => undefined);
    };

    if (!readCachedTotal()) loadPublic();
    loadPrivate();
    const onStatsChanged = () => {
      loadPublic(true);
      loadPrivate();
    };
    window.addEventListener('md-stats-changed', onStatsChanged);
    return () => {
      cancelled = true;
      window.removeEventListener('md-stats-changed', onStatsChanged);
    };
  }, [session.authenticated]);

  return (
    <Box sx={{ minHeight: '100dvh', display: 'flex', bgcolor: 'var(--md-app-bg)' }}>
      <Box component="a" href="#main-content" className="skip-link">
        跳到主要内容
      </Box>
      <Box
        component="aside"
        aria-label="侧边栏"
        sx={{
          display: { xs: 'none', md: 'flex' },
          width: 264,
          flexShrink: 0,
          alignSelf: 'flex-start',
          position: 'sticky',
          top: 0,
          height: '100dvh',
          px: 1.5,
          pt: `calc(12px + ${mdSafeArea.top})`,
          pb: `calc(12px + ${mdSafeArea.bottom})`,
          overflowY: 'auto',
        }}
      >
        <Sidebar total={total} privateTotal={privateTotal} />
      </Box>

      <Box sx={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column' }}>
        <TopBar onOpenNav={() => setNavOpen(true)} />
        <Box component="main" id="main-content" tabIndex={-1} sx={{ flex: 1, minWidth: 0 }}>
          <Suspense fallback={<LoadingState p={4} minHeight={240} label="正在加载页面" />}>
            <Outlet />
          </Suspense>
        </Box>
      </Box>

      <BottomNavigation
        component="nav"
        aria-label="移动端导航"
        showLabels
        value={onFiles ? 'files' : onPrivate ? 'private' : onAccount ? 'account' : null}
        sx={{
          display: { xs: 'flex', md: 'none' },
          position: 'fixed',
          left: 0,
          right: 0,
          bottom: 0,
          height: mdMobileNavOffset,
          zIndex: mdLayer.bottomNav,
          bgcolor: mdSurface.elevated,
          pl: mdSafeArea.left,
          pr: mdSafeArea.right,
          pb: mdSafeArea.bottom,
        }}
      >
        <BottomNavigationAction
          component={RouterLink}
          to="/"
          value="files"
          aria-current={onFiles ? 'page' : undefined}
          label="公开区"
          icon={
            <BottomIcon active={onFiles}>
              {onFiles ? <FolderRoundedIcon sx={{ fontSize: 22 }} /> : <FolderOutlinedIcon sx={{ fontSize: 22 }} />}
            </BottomIcon>
          }
          sx={bottomSx(onFiles)}
        />
        {hasPermission(session, 'private:read') && (
          <BottomNavigationAction
            component={RouterLink}
            to="/private"
            value="private"
            aria-current={onPrivate ? 'page' : undefined}
            label="我的空间"
            icon={
              <BottomIcon active={onPrivate}>
                {onPrivate ? <LockRoundedIcon sx={{ fontSize: 22 }} /> : <LockOutlinedIcon sx={{ fontSize: 22 }} />}
              </BottomIcon>
            }
            sx={bottomSx(onPrivate)}
          />
        )}
        <BottomNavigationAction
          component={RouterLink}
          to={session.authenticated ? '/account' : '/login'}
          value="account"
          aria-current={onAccount ? 'page' : undefined}
          label={session.authenticated ? '账号' : '登录'}
          icon={
            <BottomIcon active={onAccount}>
              {onAccount ? <PersonRoundedIcon sx={{ fontSize: 22 }} /> : <PersonOutlineRoundedIcon sx={{ fontSize: 22 }} />}
            </BottomIcon>
          }
          sx={bottomSx(onAccount)}
        />
      </BottomNavigation>

      <Drawer
        open={navOpen}
        onClose={() => setNavOpen(false)}
        slotProps={{
          paper: {
            sx: {
              width: 288,
              maxWidth: '86vw',
              p: 1.5,
              pt: `calc(12px + ${mdSafeArea.top})`,
              pr: `calc(12px + ${mdSafeArea.right})`,
              pb: `calc(12px + ${mdSafeArea.bottom})`,
              pl: `calc(12px + ${mdSafeArea.left})`,
              bgcolor: mdSurface.card,
              borderRadius: `0 ${mdRadius.panel} ${mdRadius.panel} 0`,
            },
          },
        }}
      >
        <Sidebar total={total} privateTotal={privateTotal} onNavigate={() => setNavOpen(false)} onClose={() => setNavOpen(false)} />
      </Drawer>
    </Box>
  );
}
