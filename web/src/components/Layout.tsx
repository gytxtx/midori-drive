import { Suspense, useEffect, useState, type ReactNode } from 'react';
import { Box, CircularProgress, Drawer, Typography } from '@mui/material';
import FolderOutlinedIcon from '@mui/icons-material/FolderOutlined';
import FolderRoundedIcon from '@mui/icons-material/FolderRounded';
import SettingsOutlinedIcon from '@mui/icons-material/SettingsOutlined';
import SettingsRoundedIcon from '@mui/icons-material/SettingsRounded';
import LockOutlinedIcon from '@mui/icons-material/LockOutlined';
import DarkModeOutlinedIcon from '@mui/icons-material/DarkModeOutlined';
import LightModeOutlinedIcon from '@mui/icons-material/LightModeOutlined';
import { Link as RouterLink, Outlet, useLocation } from 'react-router-dom';
import TopBar from './TopBar';
import Sidebar from './Sidebar';
import { api } from '../api';
import { hasPermission, useSession } from '../session';
import type { Stats } from '../types';
import type { ColorMode } from '../theme';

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
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    gap: 0.5,
    pt: 1,
    pb: 1,
    border: 0,
    bgcolor: 'transparent',
    color: active ? 'var(--md-sys-color-on-surface)' : 'var(--md-sys-color-on-surface-variant)',
    textDecoration: 'none',
    cursor: 'pointer',
    font: 'inherit',
    '&:focus-visible': {
      outline: '2px solid var(--md-sys-color-primary)',
      outlineOffset: -2,
    },
  } as const;
}

function BottomIcon({ active, children }: { active: boolean; children: ReactNode }) {
  return (
    <Box
      sx={{
        height: 32,
        minWidth: 64,
        px: 2,
        borderRadius: 999,
        display: 'grid',
        placeItems: 'center',
        bgcolor: active ? 'var(--md-sys-color-secondary-container)' : 'transparent',
        color: active ? 'var(--md-sys-color-on-secondary-container)' : 'inherit',
        transition: 'background-color 160ms ease, color 160ms ease',
      }}
    >
      {children}
    </Box>
  );
}

export default function Layout({ mode, onToggleMode }: { mode: ColorMode; onToggleMode: () => void }) {
  const { pathname } = useLocation();
  const { session } = useSession();
  const onPrivate = pathname === '/private' || pathname.startsWith('/private/');
  const [navOpen, setNavOpen] = useState(false);
  const [total, setTotal] = useState<Stats | null>(readCachedTotal);
  const onFiles = pathname === '/' || pathname.startsWith('/browse');
  const onAdmin = pathname.startsWith('/admin');

  useEffect(() => {
    let cancelled = false;

    const load = (fresh = false) => {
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

    if (!readCachedTotal()) load();
    const onStatsChanged = () => load(true);
    window.addEventListener('md-stats-changed', onStatsChanged);
    return () => {
      cancelled = true;
      window.removeEventListener('md-stats-changed', onStatsChanged);
    };
  }, []);

  return (
    <Box sx={{ minHeight: '100dvh', display: 'flex', bgcolor: 'var(--md-app-bg)' }}>
      <Box
        component="aside"
        aria-label="侧边栏"
        sx={{
          display: { xs: 'none', md: 'flex' },
          width: 256,
          flexShrink: 0,
          alignSelf: 'flex-start',
          position: 'sticky',
          top: 0,
          height: '100dvh',
          p: 1.5,
          overflowY: 'auto',
        }}
      >
        <Sidebar total={total} />
      </Box>

      <Box sx={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column' }}>
        <TopBar mode={mode} onToggleMode={onToggleMode} onOpenNav={() => setNavOpen(true)} />
        <Box component="main" id="main-content" tabIndex={-1} sx={{ flex: 1, minWidth: 0 }}>
          <Suspense fallback={<Box sx={{ p: 4 }}><CircularProgress size={28} aria-label="正在加载页面" /></Box>}>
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
          zIndex: 40,
          bgcolor: 'var(--md-sys-color-surface-container)',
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
            <BottomIcon active={onPrivate}><LockOutlinedIcon sx={{ fontSize: 22 }} /></BottomIcon>
            <Typography component="span" sx={{ fontSize: 12, fontWeight: onPrivate ? 700 : 500 }}>私有区</Typography>
          </Box>
        )}
        <Box component={RouterLink} to="/admin" aria-current={onAdmin ? 'page' : undefined} sx={bottomSx(onAdmin)}>
          <BottomIcon active={onAdmin}>
            {onAdmin ? <SettingsRoundedIcon sx={{ fontSize: 22 }} /> : <SettingsOutlinedIcon sx={{ fontSize: 22 }} />}
          </BottomIcon>
          <Typography component="span" sx={{ fontSize: 12, fontWeight: onAdmin ? 700 : 500 }}>
            管理
          </Typography>
        </Box>
        <Box component="button" type="button" onClick={onToggleMode} sx={bottomSx(false)} aria-label={mode === 'dark' ? '切换到浅色模式' : '切换到深色模式'}>
          <BottomIcon active={false}>
            {mode === 'dark' ? <LightModeOutlinedIcon sx={{ fontSize: 22 }} /> : <DarkModeOutlinedIcon sx={{ fontSize: 22 }} />}
          </BottomIcon>
          <Typography component="span" sx={{ fontSize: 12, fontWeight: 500 }}>
            {mode === 'dark' ? '浅色' : '深色'}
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
              maxWidth: '85vw',
              p: 1.5,
              bgcolor: 'var(--md-sys-color-surface-container)',
              borderRadius: '0 28px 28px 0',
            },
          },
        }}
      >
        <Sidebar total={total} onNavigate={() => setNavOpen(false)} onClose={() => setNavOpen(false)} />
      </Drawer>
    </Box>
  );
}
