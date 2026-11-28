import { Box, IconButton, InputBase, Tooltip, Typography } from '@mui/material';
import MenuRoundedIcon from '@mui/icons-material/MenuRounded';
import SearchRoundedIcon from '@mui/icons-material/SearchRounded';
import CloseRoundedIcon from '@mui/icons-material/CloseRounded';
import DarkModeOutlinedIcon from '@mui/icons-material/DarkModeOutlined';
import LightModeOutlinedIcon from '@mui/icons-material/LightModeOutlined';
import SettingsRoundedIcon from '@mui/icons-material/SettingsRounded';
import PersonOutlineRoundedIcon from '@mui/icons-material/PersonOutlineRounded';
import { Link, useLocation, useSearchParams } from 'react-router-dom';
import type { ColorMode } from '../theme';
import { useConfig } from '../config';
import { hasPermission, useSession } from '../session';

interface Props {
  mode: ColorMode;
  onToggleMode: () => void;
  onOpenNav: () => void;
}

export default function TopBar({ mode, onToggleMode, onOpenNav }: Props) {
  const { pathname } = useLocation();
  const { siteName } = useConfig();
  const { session } = useSession();
  const [params, setParams] = useSearchParams();
  const privateSpace = pathname === '/private' || pathname.startsWith('/private/');
  const onBrowse = pathname === '/' || pathname.startsWith('/browse') || privateSpace;
  const canManage = hasPermission(session, 'accounts:manage') || hasPermission(session, 'storage:manage');
  const onAdmin = pathname.startsWith('/admin') || (!canManage && pathname === '/account');
  const accountHref = canManage ? '/admin' : session.authenticated ? '/account' : '/login';
  const accountLabel = canManage ? '管理' : session.authenticated ? '账号' : '登录';
  const query = params.get('q') ?? '';
  const themeAction = mode === 'dark' ? '切换到浅色模式' : '切换到深色模式';

  let folder = '';
  try {
    folder = decodeURIComponent(pathname.replace(/^\/(?:browse|private)\/?/, '')).split('/').filter(Boolean).pop() ?? '';
  } catch {
    folder = '';
  }
  const searchLabel = privateSpace
    ? (folder ? `在「${folder}」中筛选文件` : '筛选当前空间')
    : (folder ? `搜索「${folder}」及其子目录` : '搜索公开区文件');

  const updateQuery = (value: string) => {
    const next = new URLSearchParams(params);
    if (value) next.set('q', value);
    else next.delete('q');
    setParams(next, { replace: true });
  };

  const clearSearch = () => {
    updateQuery('');
    document.getElementById('global-search')?.focus();
  };

  return (
    <Box
      component="header"
      sx={{
        position: 'sticky',
        top: 0,
        zIndex: 30,
        display: 'flex',
        alignItems: 'center',
        gap: { xs: 1, md: 2 },
        height: { xs: 64, md: 68 },
        px: { xs: 2, sm: 3, md: 4 },
        bgcolor: 'var(--md-app-bg)',
        flexShrink: 0,
      }}
    >
      <Box component="a" href="#main-content" className="skip-link">
        跳到主要内容
      </Box>

      <IconButton
        onClick={onOpenNav}
        aria-label="打开导航"
        sx={{ display: { xs: 'inline-flex', md: 'none' }, ml: -1, flexShrink: 0 }}
      >
        <MenuRoundedIcon />
      </IconButton>

      {onBrowse ? (
        <Box
          component="label"
          sx={{
            display: 'flex',
            alignItems: 'center',
            gap: 1.5,
            height: { xs: 48, md: 56 },
            px: 2,
            flex: 1,
            minWidth: 0,
            maxWidth: 768,
            borderRadius: 999,
            bgcolor: 'var(--md-sys-color-surface-container-high)',
            color: 'var(--md-sys-color-on-surface-variant)',
            cursor: 'text',
            transition: 'background-color 160ms ease, outline-color 160ms ease',
            outline: '2px solid transparent',
            outlineOffset: 1,
            '&:focus-within': {
              bgcolor: 'var(--md-sys-color-surface-container-highest)',
              outlineColor: 'var(--md-sys-color-primary)',
            },
          }}
        >
          <SearchRoundedIcon sx={{ flexShrink: 0 }} />
          <InputBase
            id="global-search"
            type="search"
            value={query}
            onChange={(event) => updateQuery(event.target.value)}
            placeholder={searchLabel}
            inputProps={{ 'aria-label': searchLabel, autoComplete: 'off', maxLength: 120 }}
            sx={{
              flex: 1,
              minWidth: 0,
              fontSize: { xs: '0.9375rem', md: '1rem' },
              color: 'var(--md-sys-color-on-surface)',
              '& input::placeholder': { color: 'var(--md-sys-color-on-surface-variant)', opacity: 1 },
              '& input::-webkit-search-cancel-button': { display: 'none' },
            }}
          />
          {query && (
            <IconButton onClick={clearSearch} aria-label="清除搜索" sx={{ width: 32, height: 32, ml: 0.5 }}>
              <CloseRoundedIcon sx={{ fontSize: 20 }} />
            </IconButton>
          )}
        </Box>
      ) : (
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5, flex: 1, minWidth: 0, pl: { xs: 0.5, md: 1 } }}>
          <Typography component="h1" variant="h6" sx={{ fontSize: { xs: '1.125rem', md: '1.25rem' }, fontWeight: 500 }} noWrap>
            {siteName}
          </Typography>
        </Box>
      )}

      <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5, ml: 'auto', flexShrink: 0 }}>
        <Tooltip title={themeAction}>
          <IconButton onClick={onToggleMode} aria-label={themeAction} sx={{ flexShrink: 0 }}>
            {mode === 'dark' ? <LightModeOutlinedIcon /> : <DarkModeOutlinedIcon />}
          </IconButton>
        </Tooltip>

        <Tooltip title={onAdmin ? (canManage ? '管理面板' : '账号') : accountLabel}>
          <Box
            component={Link}
            to={accountHref}
            aria-label={accountLabel}
            aria-current={onAdmin ? 'page' : undefined}
            sx={{
              width: 40,
              height: 40,
              flexShrink: 0,
              borderRadius: '999px',
              display: 'grid',
              placeItems: 'center',
              textDecoration: 'none',
              bgcolor: onAdmin ? 'var(--md-sys-color-primary)' : 'var(--md-sys-color-secondary-container)',
              color: onAdmin ? 'var(--md-sys-color-on-primary)' : 'var(--md-sys-color-on-secondary-container)',
              transition: 'background-color 160ms ease, transform 160ms ease',
              '&:hover': {
                bgcolor: onAdmin
                  ? 'color-mix(in srgb, var(--md-sys-color-on-primary) 8%, var(--md-sys-color-primary))'
                  : 'color-mix(in srgb, var(--md-sys-color-on-secondary-container) 8%, var(--md-sys-color-secondary-container))',
              },
              '&:active': { transform: 'scale(0.96)' },
              '&:focus-visible': { outline: '2px solid var(--md-sys-color-primary)', outlineOffset: 2 },
            }}
          >
            {canManage
              ? <SettingsRoundedIcon sx={{ fontSize: 22 }} />
              : <PersonOutlineRoundedIcon sx={{ fontSize: 22 }} />}
          </Box>
        </Tooltip>
      </Box>
    </Box>
  );
}
