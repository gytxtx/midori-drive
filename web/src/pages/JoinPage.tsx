import ArrowBackRoundedIcon from '@mui/icons-material/ArrowBackRounded';
import CloudQueueRoundedIcon from '@mui/icons-material/CloudQueueRounded';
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
import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { accountApi } from '../api';
import { useConfig } from '../config';
import { errorMessage } from '../errors';
import { useSession } from '../session';
import { mdRadius } from '../theme';

export default function JoinPage() {
  const { refresh } = useSession();
  const { siteName, passwordMinLength } = useConfig();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const code = params.get('code') ?? '';
  const [username, setUsername] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [passwordVisible, setPasswordVisible] = useState(false);
  const [busy, setBusy] = useState(false);
  const [confirmError, setConfirmError] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async () => {
    if (password !== confirm) {
      setConfirmError(true);
      setError(null);
      document.getElementById('join-confirm')?.focus();
      return;
    }
    setConfirmError(false);
    setBusy(true);
    setError(null);
    try {
      await accountApi.register({ code, username, password, displayName: displayName || undefined });
      await refresh();
      navigate('/private', { replace: true });
    } catch (cause) {
      setError(errorMessage(cause, '创建账号失败'));
    } finally {
      setBusy(false);
    }
  };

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
      <Box sx={{ width: '100%', maxWidth: 480 }}>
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
                if (!busy) void submit();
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
                  加入 {siteName}
                </Typography>
                <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
                  设置用户名和密码，创建你的个人空间
                </Typography>
              </Box>

              {!code ? (
                <Alert severity="error">邀请链接缺少有效凭证。请向管理员重新索取。</Alert>
              ) : (
                <Alert severity="info">邀请链接只可使用一次，创建账号后即失效。</Alert>
              )}

              <TextField
                label="用户名"
                value={username}
                onChange={(event) => setUsername(event.target.value)}
                helperText="3–32 个字符，创建后不可修改，用于登录"
                autoComplete="username"
                autoFocus
                fullWidth
              />
              <TextField
                label="显示名（可选）"
                value={displayName}
                onChange={(event) => setDisplayName(event.target.value)}
                autoComplete="nickname"
                fullWidth
              />
              <TextField
                label="密码"
                type={passwordVisible ? 'text' : 'password'}
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                helperText={`至少 ${passwordMinLength} 个字符`}
                autoComplete="new-password"
                slotProps={{
                  input: {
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
              <TextField
                id="join-confirm"
                label="确认密码"
                type={passwordVisible ? 'text' : 'password'}
                value={confirm}
                onChange={(event) => {
                  setConfirm(event.target.value);
                  if (confirmError) setConfirmError(false);
                }}
                autoComplete="new-password"
                error={confirmError}
                helperText={confirmError ? '两次输入的密码不一致。' : ' '}
                fullWidth
              />

              {error && <Alert severity="error">{error}</Alert>}

              <Button
                type="submit"
                variant="contained"
                disabled={busy || !code || !username || password.length < passwordMinLength}
                sx={{ minHeight: 46 }}
              >
                {busy ? <CircularProgress size={20} color="inherit" aria-label="正在创建账号" /> : '创建账号并登录'}
              </Button>

              <Typography variant="caption" color="text.secondary" sx={{ textAlign: 'center' }}>
                已有账号？
                <Link to="/login" style={{ color: 'var(--md-sys-color-primary)', fontWeight: 500 }}>
                  返回登录
                </Link>
              </Typography>
            </Stack>
          </CardContent>
        </Card>
      </Box>
    </Box>
  );
}
