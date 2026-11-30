import ArrowBackRoundedIcon from '@mui/icons-material/ArrowBackRounded';
import CloudQueueRoundedIcon from '@mui/icons-material/CloudQueueRounded';
import FingerprintRoundedIcon from '@mui/icons-material/FingerprintRounded';
import LockOutlinedIcon from '@mui/icons-material/LockOutlined';
import PersonOutlineRoundedIcon from '@mui/icons-material/PersonOutlineRounded';
import VisibilityOffOutlinedIcon from '@mui/icons-material/VisibilityOffOutlined';
import VisibilityOutlinedIcon from '@mui/icons-material/VisibilityOutlined';
import {
  Alert,
  Box,
  Button,
  Card,
  CardContent,
  CircularProgress,
  IconButton,
  InputAdornment,
  Stack,
  TextField,
  Typography,
} from '@mui/material';
import { useEffect, useState } from 'react';
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import { accountApi } from '../api';
import LoadingState from '../components/ui/LoadingState';
import { useConfig } from '../config';
import { errorCodeMessage, errorMessage } from '../errors';
import { loginWithPasskey, passkeysSupported } from '../passkeys';
import { useSession } from '../session';
import { mdRadius } from '../theme';

export default function LoginPage() {
  const { ready, session, accountDisabled, refresh } = useSession();
  const { siteName } = useConfig();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [passwordVisible, setPasswordVisible] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const target = (() => {
    const next = params.get('next') ?? '';
    return next.startsWith('/') && !next.startsWith('//') ? next : '/private';
  })();

  useEffect(() => {
    if (ready && session.authenticated) navigate(session.mustChangePassword ? '/account?force=1' : target, { replace: true });
  }, [ready, session.authenticated, session.mustChangePassword, navigate, target]);

  const login = async () => {
    setBusy(true);
    setError(null);
    try {
      const result = await accountApi.login(username, password);
      setPassword('');
      await refresh();
      navigate(result.mustChangePassword ? '/account?force=1' : target, { replace: true });
    } catch (cause) {
      setError(errorMessage(cause, '登录失败'));
    } finally {
      setBusy(false);
    }
  };

  const passkeyLogin = async () => {
    if (!username.trim()) {
      setError('请先输入用户名，再使用通行密钥。');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await loginWithPasskey(username.trim());
      await refresh();
      navigate(target, { replace: true });
    } catch (cause) {
      setError(errorMessage(cause, '通行密钥登录失败'));
    } finally {
      setBusy(false);
    }
  };

  if (!ready) {
    return (
      <Box sx={{ minHeight: '100dvh', display: 'grid', placeItems: 'center', bgcolor: 'var(--md-app-bg)' }}>
        <LoadingState layout="bare" label="正在验证登录状态" />
      </Box>
    );
  }
  if (session.authenticated) return <Navigate to={session.mustChangePassword ? '/account?force=1' : target} replace />;

  return (
    <Box
      component="main"
      id="main-content"
      sx={{
        minHeight: '100dvh',
        display: 'grid',
        placeItems: 'center',
        bgcolor: 'var(--md-app-bg)',
        px: 2,
        py: 4,
      }}
    >
      <Box sx={{ width: '100%', maxWidth: 440 }}>
        <Button component={Link} to="/" startIcon={<ArrowBackRoundedIcon />} sx={{ mb: 1.5, color: 'text.secondary' }}>
          返回公开区
        </Button>

        <Card sx={{ borderRadius: mdRadius.panel }}>
          <CardContent sx={{ p: { xs: 3, sm: 4 }, '&:last-child': { pb: { xs: 3, sm: 4 } } }}>
            <Stack
              component="form"
              spacing={2.25}
              onSubmit={(event) => {
                event.preventDefault();
                if (!busy && password) void login();
              }}
            >
              <Box sx={{ textAlign: 'center', mb: 0.5 }}>
                <Box
                  sx={{
                    display: 'inline-grid',
                    placeItems: 'center',
                    width: 60,
                    height: 60,
                    borderRadius: mdRadius.tile,
                    bgcolor: 'var(--md-sys-color-primary-container)',
                    color: 'var(--md-sys-color-on-primary-container)',
                  }}
                >
                  <CloudQueueRoundedIcon sx={{ fontSize: 32 }} />
                </Box>
                <Typography component="h1" variant="h5" sx={{ mt: 1.5 }}>
                  登录 {siteName}
                </Typography>
                <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
                  使用账号密码，或输入用户名后使用通行密钥
                </Typography>
              </Box>

              {accountDisabled && <Alert severity="warning">{errorCodeMessage('ACCOUNT_DISABLED', '账号状态异常，请联系管理员。')}</Alert>}

              <TextField
                label="用户名"
                name="username"
                value={username}
                onChange={(event) => setUsername(event.target.value)}
                autoComplete="username"
                autoFocus
                slotProps={{
                  input: {
                    startAdornment: (
                      <InputAdornment position="start">
                        <PersonOutlineRoundedIcon fontSize="small" />
                      </InputAdornment>
                    ),
                  },
                }}
                fullWidth
              />

              <TextField
                label="密码"
                name="password"
                type={passwordVisible ? 'text' : 'password'}
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                autoComplete="current-password"
                slotProps={{
                  input: {
                    startAdornment: (
                      <InputAdornment position="start">
                        <LockOutlinedIcon fontSize="small" />
                      </InputAdornment>
                    ),
                    endAdornment: (
                      <InputAdornment position="end">
                        <IconButton
                          edge="end"
                          aria-label="显示密码"
                          aria-pressed={passwordVisible}
                          onMouseDown={(event) => event.preventDefault()}
                          onClick={() => setPasswordVisible((current) => !current)}
                        >
                          {passwordVisible ? <VisibilityOffOutlinedIcon fontSize="small" /> : <VisibilityOutlinedIcon fontSize="small" />}
                        </IconButton>
                      </InputAdornment>
                    ),
                  },
                }}
                fullWidth
              />

              {error && <Alert severity="error">{error}</Alert>}

              <Button type="submit" variant="contained" disabled={busy || !password || !username} sx={{ minHeight: 46 }}>
                {busy ? <CircularProgress size={20} color="inherit" aria-label="正在登录" /> : '登录'}
              </Button>

              <Button
                variant="outlined"
                startIcon={<FingerprintRoundedIcon />}
                onClick={() => void passkeyLogin()}
                disabled={busy || !username.trim() || !passkeysSupported()}
                sx={{ minHeight: 46 }}
              >
                使用通行密钥
              </Button>

              {!passkeysSupported() && (
                <Typography variant="caption" color="text.secondary" sx={{ textAlign: 'center' }}>
                  当前浏览器不支持通行密钥，请使用密码登录
                </Typography>
              )}

              <Typography variant="caption" color="text.secondary" sx={{ textAlign: 'center' }}>
                收到邀请链接？直接打开邀请链接即可创建账号。
              </Typography>
            </Stack>
          </CardContent>
        </Card>
      </Box>
    </Box>
  );
}
