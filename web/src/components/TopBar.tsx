import CloseRoundedIcon from '@mui/icons-material/CloseRounded';
import ContrastRoundedIcon from '@mui/icons-material/ContrastRounded';
import DarkModeOutlinedIcon from '@mui/icons-material/DarkModeOutlined';
import LightModeOutlinedIcon from '@mui/icons-material/LightModeOutlined';
import LoginRoundedIcon from '@mui/icons-material/LoginRounded';
import LogoutRoundedIcon from '@mui/icons-material/LogoutRounded';
import MenuRoundedIcon from '@mui/icons-material/MenuRounded';
import PersonOutlineRoundedIcon from '@mui/icons-material/PersonOutlineRounded';
import SearchRoundedIcon from '@mui/icons-material/SearchRounded';
import SettingsOutlinedIcon from '@mui/icons-material/SettingsOutlined';
import {
  Alert,
  AppBar,
  Avatar,
  Box,
  Button,
  Chip,
  Divider,
  IconButton,
  InputBase,
  ListItemIcon,
  Menu,
  MenuItem,
  ToggleButton,
  ToggleButtonGroup,
  Toolbar,
  Tooltip,
  Typography,
} from '@mui/material';
import { useState } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { accountApi } from '../api';
import { useConfig } from '../config';
import { announceLogout, hasPermission, useSession } from '../session';
import { mdLayer, mdRadius, mdSafeArea, mdSurface, motionAllowed, type ThemePreference, useThemeMode } from '../theme';

interface Props {
  onOpenNav: () => void;
}

function pageHeading(pathname: string, siteName: string): string {
  if (pathname.startsWith('/admin/users')) return '账号与邀请';
  if (pathname.startsWith('/admin/storage')) return '存储与挂载';
  if (pathname.startsWith('/admin')) return '管理控制台';
  if (pathname === '/account') return '个人账号与安全';
  if (pathname === '/shortcuts') return '收藏与最近';
  if (pathname === '/trash') return '回收站';
  if (pathname === '/shares') return '我的分享';
  if (pathname === '/publish') return '发布任务';
  return siteName;
}

/** Sticky top bar with global search capsule on browse pages and unified user/theme menu. */
export default function TopBar({ onOpenNav }: Props) {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const { siteName } = useConfig();
  const { session, refresh } = useSession();
  const { preference, setPreference } = useThemeMode();
  const [params, setParams] = useSearchParams();
  const [menuAnchor, setMenuAnchor] = useState<HTMLElement | null>(null);
  const [loggingOut, setLoggingOut] = useState(false);
  const [logoutError, setLogoutError] = useState(false);

  const privateSpace = pathname === '/private' || pathname.startsWith('/private/');
  const onBrowse = pathname === '/' || pathname.startsWith('/browse') || privateSpace;
  const canManageAccounts = hasPermission(session, 'accounts:manage');
  const canManageStorage = hasPermission(session, 'storage:manage');
  const adminPath = canManageAccounts ? '/admin' : '/admin/storage';
  const query = params.get('q') ?? '';

  let folder = '';
  try {
    folder =
      decodeURIComponent(pathname.replace(/^\/(?:browse|private)\/?/, ''))
        .split('/')
        .filter(Boolean)
        .pop() ?? '';
  } catch {
    folder = '';
  }
  const searchLabel = folder ? `搜索「${folder}」及其子目录` : privateSpace ? '搜索私有空间文件' : '搜索公开区文件';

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

  const handleLogout = async () => {
    setLoggingOut(true);
    setLogoutError(false);
    setMenuAnchor(null);
    try {
      await accountApi.logout();
      announceLogout();
      await refresh();
      navigate('/login', { replace: true });
    } catch {
      setLogoutError(true);
    } finally {
      setLoggingOut(false);
    }
  };

  const displayTitle = session.displayName || session.username || '访客';
  const avatarText = session.authenticated ? displayTitle.slice(0, 1).toUpperCase() : '';

  return (
    <>
      <AppBar
        component="header"
        position="sticky"
        sx={{
          top: 0,
          zIndex: mdLayer.topBar,
          height: { xs: `calc(64px + ${mdSafeArea.top})`, md: `calc(70px + ${mdSafeArea.top})` },
          bgcolor: mdSurface.canvas,
          flexShrink: 0,
        }}
      >
        <Toolbar
          sx={{
            display: 'flex',
            alignItems: 'center',
            gap: { xs: 1, md: 2 },
            height: '100%',
            minHeight: 0,
            pt: mdSafeArea.top,
            pr: `max(16px, ${mdSafeArea.right})`,
            pb: 0,
            pl: `max(16px, ${mdSafeArea.left})`,
          }}
        >
          <IconButton onClick={onOpenNav} aria-label="打开导航" sx={{ display: { xs: 'inline-flex', md: 'none' }, ml: -1, flexShrink: 0 }}>
            <MenuRoundedIcon />
          </IconButton>

          {onBrowse ? (
            <Box
              component="label"
              sx={{
                display: 'flex',
                alignItems: 'center',
                gap: { xs: 1, sm: 1.5 },
                height: { xs: 46, md: 50 },
                px: { xs: 1.5, sm: 2 },
                flex: 1,
                minWidth: 0,
                maxWidth: 720,
                borderRadius: mdRadius.pill,
                bgcolor: mdSurface.card,
                color: 'var(--md-sys-color-on-surface-variant)',
                cursor: 'text',
                [motionAllowed]: {
                  transition: 'background-color var(--md-sys-motion-duration-short3) var(--md-sys-motion-easing-standard)',
                },
                '@media (hover: hover)': { '&:hover': { bgcolor: mdSurface.elevated } },
                '&:focus-within': {
                  bgcolor: mdSurface.highest,
                  outline: '2px solid var(--md-sys-color-primary)',
                  outlineOffset: -2,
                },
              }}
            >
              <SearchRoundedIcon fontSize="small" />
              <InputBase
                id="global-search"
                type="search"
                value={query}
                onChange={(event) => updateQuery(event.target.value)}
                placeholder={folder ? `在「${folder}」中搜索…` : searchLabel}
                inputProps={{ 'aria-label': searchLabel, autoComplete: 'off', maxLength: 120 }}
                sx={{
                  flex: 1,
                  minWidth: 0,
                  typography: 'body1',
                  color: 'var(--md-sys-color-on-surface)',
                  '& input::placeholder': { color: 'var(--md-sys-color-on-surface-variant)', opacity: 1 },
                  '& input::-webkit-search-cancel-button': { display: 'none' },
                }}
              />
              {query && (
                <IconButton onClick={clearSearch} aria-label="清除搜索" size="small" sx={{ mr: -0.75 }}>
                  <CloseRoundedIcon fontSize="small" />
                </IconButton>
              )}
            </Box>
          ) : (
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5, flex: 1, minWidth: 0, pl: { xs: 0.5, md: 1 } }}>
              <Typography component="span" variant="subtitle1" sx={{ fontWeight: 600 }} noWrap>
                {pageHeading(pathname, siteName)}
              </Typography>
            </Box>
          )}

          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, ml: 'auto', flexShrink: 0 }}>
            <Tooltip title={session.authenticated ? `${displayTitle}：菜单与外观` : '菜单与外观'}>
              <IconButton
                onClick={(event) => setMenuAnchor(event.currentTarget)}
                aria-label="用户与外观菜单"
                aria-haspopup="menu"
                aria-expanded={Boolean(menuAnchor)}
                sx={{ p: 0.25, width: { xs: 44, md: 42 }, height: { xs: 44, md: 42 } }}
              >
                <Avatar
                  sx={{
                    width: 36,
                    height: 36,
                    typography: 'subtitle2',
                    fontWeight: 600,
                    bgcolor: session.authenticated ? 'var(--md-sys-color-primary-container)' : mdSurface.highest,
                    color: session.authenticated ? 'var(--md-sys-color-on-primary-container)' : 'var(--md-sys-color-on-surface-variant)',
                  }}
                >
                  {session.authenticated ? avatarText : <PersonOutlineRoundedIcon fontSize="small" />}
                </Avatar>
              </IconButton>
            </Tooltip>

            <Menu
              anchorEl={menuAnchor}
              open={Boolean(menuAnchor)}
              onClose={() => setMenuAnchor(null)}
              anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }}
              transformOrigin={{ vertical: 'top', horizontal: 'right' }}
              slotProps={{
                paper: { sx: { width: 272, maxWidth: `calc(100vw - 24px - ${mdSafeArea.left} - ${mdSafeArea.right})`, mt: 0.75 } },
              }}
            >
              <Box sx={{ px: 1.5, py: 1.5, bgcolor: mdSurface.card, borderRadius: mdRadius.badge }}>
                {session.authenticated ? (
                  <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.25 }}>
                    <Avatar
                      sx={{
                        width: 38,
                        height: 38,
                        typography: 'subtitle2',
                        fontWeight: 600,
                        bgcolor: 'var(--md-sys-color-primary-container)',
                        color: 'var(--md-sys-color-on-primary-container)',
                      }}
                    >
                      {avatarText}
                    </Avatar>
                    <Box sx={{ minWidth: 0, flex: 1 }}>
                      <Typography variant="subtitle2" noWrap>
                        {displayTitle}
                      </Typography>
                      <Typography variant="caption" color="text.secondary" noWrap sx={{ display: 'block' }}>
                        @{session.username}
                      </Typography>
                    </Box>
                    <Chip
                      size="small"
                      label={session.role === 'administrator' ? '管理员' : '成员'}
                      color={session.role === 'administrator' ? 'primary' : 'default'}
                    />
                  </Box>
                ) : (
                  <Typography variant="body2" color="text.secondary">
                    未登录，正在以访客身份浏览公开区
                  </Typography>
                )}
              </Box>

              <Divider sx={{ my: 0.75 }} />

              <Box sx={{ px: 2, py: 1 }}>
                <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 1, fontWeight: 600 }}>
                  外观主题
                </Typography>
                <ToggleButtonGroup
                  exclusive
                  fullWidth
                  size="small"
                  value={preference}
                  onChange={(_event, next: ThemePreference | null) => {
                    if (next) setPreference(next);
                  }}
                  aria-label="选择外观主题"
                >
                  <ToggleButton value="light" aria-label="浅色模式" sx={{ gap: 0.5, typography: 'caption', px: 0.5 }}>
                    <LightModeOutlinedIcon fontSize="inherit" />
                    浅色
                  </ToggleButton>
                  <ToggleButton value="dark" aria-label="深色模式" sx={{ gap: 0.5, typography: 'caption', px: 0.5 }}>
                    <DarkModeOutlinedIcon fontSize="inherit" />
                    深色
                  </ToggleButton>
                  <ToggleButton value="system" aria-label="跟随系统" sx={{ gap: 0.5, typography: 'caption', px: 0.5 }}>
                    <ContrastRoundedIcon fontSize="inherit" />
                    系统
                  </ToggleButton>
                </ToggleButtonGroup>
              </Box>

              <Divider sx={{ my: 0.75 }} />

              {session.authenticated ? (
                [
                  <MenuItem key="account" component={Link} to="/account" onClick={() => setMenuAnchor(null)}>
                    <ListItemIcon sx={{ minWidth: 28 }}>
                      <PersonOutlineRoundedIcon fontSize="small" />
                    </ListItemIcon>
                    个人账号与安全
                  </MenuItem>,
                  (canManageAccounts || canManageStorage) && (
                    <MenuItem key="admin" component={Link} to={adminPath} onClick={() => setMenuAnchor(null)}>
                      <ListItemIcon sx={{ minWidth: 28 }}>
                        <SettingsOutlinedIcon fontSize="small" />
                      </ListItemIcon>
                      管理控制台
                    </MenuItem>
                  ),
                  <MenuItem key="logout" disabled={loggingOut} onClick={() => void handleLogout()} sx={{ color: 'error.main' }}>
                    <ListItemIcon sx={{ minWidth: 28, color: 'inherit' }}>
                      <LogoutRoundedIcon fontSize="small" />
                    </ListItemIcon>
                    退出登录
                  </MenuItem>,
                ]
              ) : (
                <MenuItem component={Link} to="/login" onClick={() => setMenuAnchor(null)}>
                  <ListItemIcon sx={{ minWidth: 28 }}>
                    <LoginRoundedIcon fontSize="small" />
                  </ListItemIcon>
                  登录账号
                </MenuItem>
              )}
            </Menu>
          </Box>
        </Toolbar>
      </AppBar>
      {logoutError && (
        <Alert
          severity="error"
          onClose={() => setLogoutError(false)}
          action={
            <Button size="small" onClick={() => void handleLogout()} disabled={loggingOut}>
              重试
            </Button>
          }
          sx={{
            position: 'fixed',
            top: { xs: `calc(72px + ${mdSafeArea.top})`, md: `calc(78px + ${mdSafeArea.top})` },
            right: { xs: `calc(12px + ${mdSafeArea.right})`, sm: 24 },
            zIndex: mdLayer.uploadDock,
            maxWidth: `calc(100vw - 24px - ${mdSafeArea.left} - ${mdSafeArea.right})`,
          }}
        >
          未能确认退出，当前会话可能仍然有效。请重试。
        </Alert>
      )}
    </>
  );
}
