import FolderOutlinedIcon from '@mui/icons-material/FolderOutlined';
import FolderRoundedIcon from '@mui/icons-material/FolderRounded';
import LockOutlinedIcon from '@mui/icons-material/LockOutlined';
import LockRoundedIcon from '@mui/icons-material/LockRounded';
import PersonOutlineRoundedIcon from '@mui/icons-material/PersonOutlineRounded';
import PersonRoundedIcon from '@mui/icons-material/PersonRounded';
import { Box, Drawer, Typography } from '@mui/material';
import { type ReactNode, Suspense, useEffect, useState } from 'react';
import { Outlet, Link as RouterLink, useLocation, useNavigate } from 'react-router-dom';
import { api } from '../api';
import { hasPermission, useSession } from '../session';
import { mdLayer, mdRadius, mdSurface, motionAllowed } from '../theme';
import type { Stats } from '../types';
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
    minHeight: 64,
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 0.5,
    pt: 1.25,
    pb: 1.5,
    border: 0,
    bgcolor: 'transparent',
    color: active ? 'var(--md-sys-color-on-surface)' : 'var(--md-sys-color-on-surface-variant)',
    textDecoration: 'none',
    cursor: 'pointer',
    font: 'inherit',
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
        [motionAllowed]: { transition: 'background-color 160ms ease, color 160ms ease' },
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

  useEffect(() => {
    let cancelled = false;

    const loadPublic = (fresh = false) => {
      api<Stats>(`/api/size?path=${fresh ? '&fresh=1' : ''}`)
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
      api<Stats>('/api/private/size?path=')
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
          py: 1.5,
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

      <Box
        component="nav"
        aria-label="移动端导航"
        sx={{
          display: { xs: 'flex', md: 'none' },
          position: 'fixed',
          left: 0,
          right: 0,
          bottom: 0,
          zIndex: mdLayer.bottomNav,
          bgcolor: mdSurface.card,
          borderTop: '1px solid var(--md-sys-color-outline-variant)',
          pb: 'env(safe-area-inset-bottom)',
        }}
      >
        <Box component={RouterLink} to="/" aria-current={onFiles ? 'page' : undefined} sx={bottomSx(onFiles)}>
          <BottomIcon active={onFiles}>
            {onFiles ? <FolderRoundedIcon sx={{ fontSize: 22 }} /> : <FolderOutlinedIcon sx={{ fontSize: 22 }} />}
          </BottomIcon>
          <Typography component="span" sx={{ fontSize: 12, fontWeight: onFiles ? 700 : 500 }}>
            公开区
          </Typography>
        </Box>
        {hasPermission(session, 'private:read') && (
          <Box component={RouterLink} to="/private" aria-current={onPrivate ? 'page' : undefined} sx={bottomSx(onPrivate)}>
            <BottomIcon active={onPrivate}>
              {onPrivate ? <LockRoundedIcon sx={{ fontSize: 22 }} /> : <LockOutlinedIcon sx={{ fontSize: 22 }} />}
            </BottomIcon>
            <Typography component="span" sx={{ fontSize: 12, fontWeight: onPrivate ? 700 : 500 }}>
              我的空间
            </Typography>
          </Box>
        )}
        <Box
          component={RouterLink}
          to={session.authenticated ? '/account' : '/login'}
          aria-current={onAccount ? 'page' : undefined}
          sx={bottomSx(onAccount)}
        >
          <BottomIcon active={onAccount}>
            {onAccount ? <PersonRoundedIcon sx={{ fontSize: 22 }} /> : <PersonOutlineRoundedIcon sx={{ fontSize: 22 }} />}
          </BottomIcon>
          <Typography component="span" sx={{ fontSize: 12, fontWeight: onAccount ? 700 : 500 }}>
            {session.authenticated ? '账号' : '登录'}
          </Typography>
        </Box>
      </Box>

      <Drawer
        open={navOpen}
        onClose={() => setNavOpen(false)}
        slotProps={{
          paper: {
            sx: {
              width: 288,
              maxWidth: '86vw',
              p: 1.5,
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
