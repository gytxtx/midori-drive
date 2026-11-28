import { useEffect, useState } from 'react';
import {
  Alert,
  Box,
  Button,
  Card,
  CardContent,
  Chip,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogContentText,
  DialogTitle,
  Divider,
  IconButton,
  InputAdornment,
  Stack,
  TextField,
  Tooltip,
  Typography,
} from '@mui/material';
import FingerprintRoundedIcon from '@mui/icons-material/FingerprintRounded';
import LogoutRoundedIcon from '@mui/icons-material/LogoutRounded';
import DeleteOutlineRoundedIcon from '@mui/icons-material/DeleteOutlineRounded';
import ShieldOutlinedIcon from '@mui/icons-material/ShieldOutlined';
import PersonOutlineRoundedIcon from '@mui/icons-material/PersonOutlineRounded';
import LockOutlinedIcon from '@mui/icons-material/LockOutlined';
import VisibilityOutlinedIcon from '@mui/icons-material/VisibilityOutlined';
import VisibilityOffOutlinedIcon from '@mui/icons-material/VisibilityOffOutlined';
import FolderOutlinedIcon from '@mui/icons-material/FolderOutlined';
import { Link } from 'react-router-dom';
import { deleteJson, postJson } from '../api';
import { useConfig } from '../config';
import { errorMessage } from '../errors';
import { announceLogout, hasPermission, useSession } from '../session';
import { loginWithPasskey, passkeysSupported, registerPasskey } from '../passkeys';
import { formatDate } from '../util';
import type { PasskeyInfo } from '../types';

const adminCard = { borderRadius: '24px', bgcolor: 'var(--md-sys-color-surface-container)' };
const pageWrap = { px: { xs: 0, md: 2 }, pt: { xs: 0, md: 2 }, pb: { xs: '84px', md: 2 } };
const panelSx = {
  bgcolor: 'var(--md-sys-color-surface-container-low)',
  borderRadius: { xs: 0, md: '28px' },
  p: { xs: 2, sm: 3, md: 3.5 },
  minHeight: { xs: 'calc(100dvh - 148px)', md: 'calc(100dvh - 84px)' },
};

export default function AdminPage() {
  const { ready, session, refresh } = useSession();
  const { adminUsername } = useConfig();
  const [loggingOut, setLoggingOut] = useState(false);
  const [username, setUsername] = useState(adminUsername);
  const [usernameTouched, setUsernameTouched] = useState(false);
  const [password, setPassword] = useState('');
  const [passwordVisible, setPasswordVisible] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [passkeyBusy, setPasskeyBusy] = useState(false);
  const [passkeyLabel, setPasskeyLabel] = useState('');
  const [notice, setNotice] = useState<string | null>(null);
  const [pendingPasskey, setPendingPasskey] = useState<PasskeyInfo | null>(null);
  const [removingPasskey, setRemovingPasskey] = useState(false);

  useEffect(() => {
    if (!usernameTouched) setUsername(adminUsername);
  }, [adminUsername, usernameTouched]);

  const login = async () => {
    setLoading(true);
    setError(null);
    try {
      await postJson('/api/admin/login', { username, password });
      setPassword('');
      setPasswordVisible(false);
      await refresh();
      setNotice('登录成功');
    } catch (err) {
      setError(errorMessage(err, '登录失败'));
    } finally {
      setLoading(false);
    }
  };

  const passkeyLogin = async () => {
    setLoading(true);
    setError(null);
    try {
      await loginWithPasskey();
      await refresh();
      setNotice('已使用通行密钥登录');
    } catch (err) {
      setError(errorMessage(err, '通行密钥登录失败'));
    } finally {
      setLoading(false);
    }
  };

  const logout = async () => {
    setLoggingOut(true);
    setError(null);
    try {
      await postJson('/api/admin/logout');
      announceLogout();
      await refresh();
    } catch {
      setError('退出登录失败，请重试。');
    } finally {
      setLoggingOut(false);
    }
  };

  const addPasskey = async () => {
    setPasskeyBusy(true);
    setError(null);
    try {
      await registerPasskey(passkeyLabel.trim() || '通行密钥');
      setPasskeyLabel('');
      await refresh();
      setNotice('已添加通行密钥');
    } catch (err) {
      setError(errorMessage(err, '添加通行密钥失败'));
    } finally {
      setPasskeyBusy(false);
    }
  };

  const removePasskey = async () => {
    if (!pendingPasskey || removingPasskey) return;
    setRemovingPasskey(true);
    setError(null);
    try {
      await deleteJson(`/api/admin/passkey/${encodeURIComponent(pendingPasskey.id)}`);
      await refresh();
      setNotice('已删除通行密钥');
    } catch (err) {
      setError(errorMessage(err, '删除失败'));
    } finally {
      setRemovingPasskey(false);
      setPendingPasskey(null);
    }
  };

  if (!ready) return <Box sx={{ p: 4 }}><CircularProgress size={28} aria-label="正在验证登录状态" /></Box>;

  if (!session.authenticated) {
    return (
      <Box sx={pageWrap}>
        <Box sx={{ ...panelSx, display: 'grid', placeItems: 'center', py: { xs: 3, md: 8 } }}>
          <Card sx={{ width: '100%', maxWidth: 432, borderRadius: '28px', bgcolor: 'var(--md-sys-color-surface-container)' }}>
            <CardContent sx={{ p: { xs: 3, sm: 4 }, '&:last-child': { pb: { xs: 3, sm: 4 } } }}>
          <Stack
            component="form"
            spacing={2.5}
            onSubmit={(event) => {
              event.preventDefault();
              if (!loading && password) void login();
            }}
          >
            <Box sx={{ textAlign: 'center' }}>
              <Box sx={{ display: 'inline-grid', placeItems: 'center', width: 56, height: 56, borderRadius: '16px', bgcolor: 'var(--md-sys-color-primary-container)', color: 'var(--md-sys-color-on-primary-container)' }}>
                <ShieldOutlinedIcon sx={{ fontSize: 32 }} />
              </Box>
              <Typography component="h1" variant="h5" sx={{ mt: 1 }}>
                管理员登录
              </Typography>
            </Box>
            <TextField
              label="用户名"
              name="username"
              value={username}
              onChange={(event) => {
                setUsernameTouched(true);
                setUsername(event.target.value);
              }}
              autoComplete="username"
              slotProps={{ input: { startAdornment: <InputAdornment position="start"><PersonOutlineRoundedIcon fontSize="small" /></InputAdornment> } }}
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
                  startAdornment: <InputAdornment position="start"><LockOutlinedIcon fontSize="small" /></InputAdornment>,
                  endAdornment: (
                    <InputAdornment position="end">
                      <IconButton
                        edge="end" aria-label="显示密码" aria-pressed={passwordVisible}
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
            <Button type="submit" variant="contained" disabled={loading || !password} sx={{ minHeight: 48 }}>
              {loading ? <CircularProgress size={20} color="inherit" aria-label="正在登录" /> : '登录'}
            </Button>
            {Boolean(session.passkeyCount) && (
              <Button
                variant="outlined"
                startIcon={<FingerprintRoundedIcon />}
                onClick={passkeyLogin}
                disabled={loading || !passkeysSupported()}
                sx={{ minHeight: 48 }}
              >
                使用通行密钥
              </Button>
            )}
            {!passkeysSupported() && (
              <Typography variant="caption" color="text.secondary" textAlign="center">
                当前浏览器不支持通行密钥，请使用密码登录
              </Typography>
            )}
          </Stack>
        </CardContent>
          </Card>
        </Box>
      </Box>
    );
  }

  const passkeys = session.passkeys ?? [];
  const canManagePasskeys = hasPermission(session, 'passkeys:manage');

  return (
    <Box sx={pageWrap}>
      <Box sx={panelSx}>
        <Stack spacing={2.5}>
          <Box
            component="header"
            sx={{ display: 'flex', alignItems: 'center', gap: 2, flexWrap: 'wrap', pb: 0.5 }}
          >
            <Box sx={{ flex: 1, minWidth: 0 }}>
              <Typography component="h1" variant="h4" sx={{ fontSize: { xs: '1.5rem', sm: '2rem' } }}>
                {canManagePasskeys ? '管理面板' : '账号'}
              </Typography>
              <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5, overflowWrap: 'anywhere' }}>
                已登录为 {session.username}
              </Typography>
            </Box>
            <Button variant="outlined" startIcon={<LogoutRoundedIcon />} onClick={logout} disabled={loggingOut}>
              退出登录
            </Button>
          </Box>

      {error && <Alert severity="error" onClose={() => setError(null)}>{error}</Alert>}
      {notice && <Alert severity="success" onClose={() => setNotice(null)}>{notice}</Alert>}

      {canManagePasskeys && <Card component="section" elevation={0} sx={adminCard}>
        <CardContent>
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap' }}>
            <FingerprintRoundedIcon color="primary" />
            <Typography component="h2" variant="h6" sx={{ flex: 1 }}>
              通行密钥
            </Typography>
            <Chip size="small" label={`${passkeys.length} 把`} />
          </Box>
          <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
            使用系统指纹、面容、PIN 或硬件安全密钥登录。密码始终保留，作为恢复手段。
          </Typography>

          {passkeys.length === 0 ? (
            <Alert severity="info" sx={{ mt: 2 }}>
              还没有注册通行密钥。建议在手机或电脑上添加一把。
            </Alert>
          ) : (
            <Stack divider={<Divider flexItem />} sx={{ mt: 2 }}>
              {passkeys.map((item) => (
                <Box key={item.id} sx={{ display: 'flex', alignItems: 'center', gap: 1, py: 1 }}>
                  <FingerprintRoundedIcon color="primary" fontSize="small" />
                  <Box sx={{ flex: 1, minWidth: 0 }}>
                    <Typography variant="body2" noWrap>
                      {item.label}
                    </Typography>
                    <Typography variant="caption" color="text.secondary">
                      添加于 {formatDate(item.createdAt)}
                    </Typography>
                  </Box>
                  <Tooltip title="删除">
                    <IconButton onClick={() => setPendingPasskey(item)} aria-label={`删除通行密钥 ${item.label}`}>
                      <DeleteOutlineRoundedIcon fontSize="small" />
                    </IconButton>
                  </Tooltip>
                </Box>
              ))}
            </Stack>
          )}

          <Box sx={{ display: 'flex', gap: 1, mt: 2, flexWrap: 'wrap' }}>
            <TextField
              label="名称（可选）"
              value={passkeyLabel}
              onChange={(event) => setPasskeyLabel(event.target.value)}
              sx={{ flex: '1 1 180px' }}
            />
            <Button
              variant="contained"
              startIcon={<FingerprintRoundedIcon />}
              onClick={addPasskey}
              disabled={passkeyBusy || !passkeysSupported()}
            >
              {passkeyBusy ? '等待验证…' : '添加通行密钥'}
            </Button>
          </Box>
          {!passkeysSupported() && (
            <Typography variant="caption" color="error" display="block" sx={{ mt: 1 }}>
              当前浏览器不支持 WebAuthn（需要 HTTPS 与支持的浏览器）
            </Typography>
          )}
        </CardContent>
      </Card>}

      <Card component="section" elevation={0} sx={adminCard}>
        <CardContent>
          <Stack direction="row" spacing={1} alignItems="center">
            <FolderOutlinedIcon color="primary" />
            <Typography component="h2" variant="h6">文件</Typography>
          </Stack>
          <Stack direction="row" spacing={1} useFlexGap sx={{ mt: 1.5, flexWrap: 'wrap' }}>
            {hasPermission(session, 'private:read') && <Button component={Link} to="/private" variant="contained">私有区</Button>}
            <Button component={Link} to="/" variant="outlined">公开区</Button>
            {hasPermission(session, 'shares:manage') && <Button component={Link} to="/shares">我的分享</Button>}
            {hasPermission(session, 'publish:manage') && <Button component={Link} to="/publish">发布任务</Button>}
            {hasPermission(session, 'storage:manage') && <Button component={Link} to="/admin/storage">存储</Button>}
          </Stack>
        </CardContent>
      </Card>

      <Typography variant="caption" color="text.secondary" textAlign="center">
        会话有效期 7 天 · 登录与上传接口按 IP 限流
      </Typography>
      <Dialog
        open={canManagePasskeys && Boolean(pendingPasskey)}
        onClose={() => !removingPasskey && setPendingPasskey(null)}
        fullWidth
        maxWidth="xs"
        aria-labelledby="remove-passkey-title"
      >
        <DialogTitle id="remove-passkey-title">删除通行密钥</DialogTitle>
        <DialogContent>
          <DialogContentText sx={{ overflowWrap: 'anywhere' }}>确定要删除「{pendingPasskey?.label}」吗？</DialogContentText>
        </DialogContent>
        <DialogActions>
          <Button autoFocus disabled={removingPasskey} onClick={() => setPendingPasskey(null)}>取消</Button>
          <Button variant="contained" color="error" disabled={removingPasskey} onClick={removePasskey}>删除</Button>
        </DialogActions>
      </Dialog>
        </Stack>
      </Box>
    </Box>
  );
}
