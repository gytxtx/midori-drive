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
  Stack,
  TextField,
  Tooltip,
  Typography,
} from '@mui/material';
import FingerprintRoundedIcon from '@mui/icons-material/FingerprintRounded';
import LogoutRoundedIcon from '@mui/icons-material/LogoutRounded';
import DeleteOutlineRoundedIcon from '@mui/icons-material/DeleteOutlineRounded';
import PersonOutlineRoundedIcon from '@mui/icons-material/PersonOutlineRounded';
import KeyRoundedIcon from '@mui/icons-material/KeyRounded';
import DevicesRoundedIcon from '@mui/icons-material/DevicesRounded';
import { Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import { deleteJson, postJson, putJson } from '../api';
import { useConfig } from '../config';
import { errorMessage } from '../errors';
import { announceLogout, useSession } from '../session';
import { passkeysSupported, registerPasskey } from '../passkeys';
import { formatDate } from '../util';
import type { PasskeyInfo } from '../types';

const card = { borderRadius: '24px', bgcolor: 'var(--md-sys-color-surface-container)' };

export default function AccountPage() {
  const { ready, session, refresh } = useSession();
  const { passwordMinLength } = useConfig();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const forced = params.get('force') === '1' || session.mustChangePassword === true;
  const [displayName, setDisplayName] = useState(session.displayName ?? '');
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [passkeyLabel, setPasskeyLabel] = useState('');
  const [pendingPasskey, setPendingPasskey] = useState<PasskeyInfo | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    setDisplayName(session.displayName ?? '');
  }, [session.displayName]);

  if (!ready) return <Box sx={{ p: 4 }}><CircularProgress size={28} aria-label="正在验证登录状态" /></Box>;
  if (!session.authenticated) return <Navigate to="/login?next=/account" replace />;

  const saveProfile = async () => {
    setBusy('profile');
    setError(null);
    setNotice(null);
    try {
      await putJson('/api/admin/profile', { displayName: displayName.trim() || null });
      await refresh();
      setNotice('显示名已更新。');
    } catch (cause) {
      setError(errorMessage(cause, '保存失败'));
    } finally {
      setBusy(null);
    }
  };

  const changePassword = async () => {
    if (newPassword !== confirmPassword) {
      setError('两次输入的新密码不一致。');
      return;
    }
    setBusy('password');
    setError(null);
    setNotice(null);
    try {
      await postJson('/api/admin/password', { currentPassword, newPassword });
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      await refresh();
      setNotice('密码已更新，其他设备上的会话已失效。');
      if (forced) navigate('/private', { replace: true });
    } catch (cause) {
      setError(errorMessage(cause, '修改密码失败'));
    } finally {
      setBusy(null);
    }
  };

  const addPasskey = async () => {
    setBusy('passkey-add');
    setError(null);
    setNotice(null);
    try {
      await registerPasskey(passkeyLabel.trim() || '通行密钥');
      setPasskeyLabel('');
      await refresh();
      setNotice('已添加通行密钥。');
    } catch (cause) {
      setError(errorMessage(cause, '添加通行密钥失败'));
    } finally {
      setBusy(null);
    }
  };

  const removePasskey = async () => {
    if (!pendingPasskey) return;
    setBusy('passkey-remove');
    setError(null);
    setNotice(null);
    try {
      await deleteJson(`/api/admin/passkey/${encodeURIComponent(pendingPasskey.id)}`);
      setPendingPasskey(null);
      await refresh();
      setNotice('已删除通行密钥。');
    } catch (cause) {
      setError(errorMessage(cause, '删除失败'));
    } finally {
      setBusy(null);
    }
  };

  const revokeOthers = async () => {
    setBusy('sessions');
    setError(null);
    setNotice(null);
    try {
      await postJson('/api/admin/sessions/revoke-others');
      setNotice('其他设备上的会话已退出。');
    } catch (cause) {
      setError(errorMessage(cause, '操作失败'));
    } finally {
      setBusy(null);
    }
  };

  const logout = async () => {
    setBusy('logout');
    try {
      await postJson('/api/admin/logout');
      announceLogout();
      await refresh();
      navigate('/login', { replace: true });
    } finally {
      setBusy(null);
    }
  };

  const passkeys = session.passkeys ?? [];

  return (
    <Box sx={{ maxWidth: 860, mx: 'auto', px: { xs: 2, md: 4 }, pt: 2, pb: { xs: 12, md: 4 } }}>
      <Stack spacing={2.5}>
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 2, flexWrap: 'wrap' }}>
          <Box sx={{ flex: 1, minWidth: 0 }}>
            <Typography component="h1" variant="h4" sx={{ fontSize: { xs: '1.5rem', sm: '2rem' } }}>账号</Typography>
            <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5, overflowWrap: 'anywhere' }}>
              已登录为 {session.username} · {session.role === 'administrator' ? '管理员' : '成员'}
            </Typography>
          </Box>
          <Button variant="outlined" startIcon={<LogoutRoundedIcon />} onClick={() => void logout()} disabled={busy !== null}>
            退出登录
          </Button>
        </Box>

        {forced && <Alert severity="warning">管理员已重置你的密码，请先设置新密码再继续使用。</Alert>}
        {error && <Alert severity="error" onClose={() => setError(null)}>{error}</Alert>}
        {notice && <Alert severity="success" onClose={() => setNotice(null)}>{notice}</Alert>}

        <Card component="section" elevation={0} sx={card}>
          <CardContent>
            <Stack direction="row" spacing={1} alignItems="center">
              <PersonOutlineRoundedIcon color="primary" />
              <Typography component="h2" variant="h6">资料</Typography>
            </Stack>
            <Stack spacing={2} sx={{ mt: 2, maxWidth: 420 }}>
              <TextField label="用户名" value={session.username ?? ''} slotProps={{ input: { readOnly: true } }}
                helperText="用户名用于登录，创建后不可修改" />
              <TextField label="显示名" value={displayName} onChange={(event) => setDisplayName(event.target.value)}
                helperText="留空则显示用户名" />
              <Box>
                <Button variant="contained" onClick={() => void saveProfile()} disabled={busy !== null}>保存资料</Button>
              </Box>
            </Stack>
          </CardContent>
        </Card>

        <Card component="section" elevation={0} sx={card}>
          <CardContent>
            <Stack direction="row" spacing={1} alignItems="center">
              <KeyRoundedIcon color="primary" />
              <Typography component="h2" variant="h6">修改密码</Typography>
            </Stack>
            <Stack spacing={2} sx={{ mt: 2, maxWidth: 420 }}>
              <TextField label="当前密码" type="password" value={currentPassword}
                onChange={(event) => setCurrentPassword(event.target.value)} autoComplete="current-password" />
              <TextField label="新密码" type="password" value={newPassword}
                onChange={(event) => setNewPassword(event.target.value)} autoComplete="new-password"
                helperText={`至少 ${passwordMinLength} 个字符`} />
              <TextField label="确认新密码" type="password" value={confirmPassword}
                onChange={(event) => setConfirmPassword(event.target.value)} autoComplete="new-password" />
              <Box>
                <Button variant="contained" onClick={() => void changePassword()}
                  disabled={busy !== null || !currentPassword || newPassword.length < passwordMinLength || !confirmPassword}>
                  更新密码
                </Button>
              </Box>
            </Stack>
          </CardContent>
        </Card>

        <Card component="section" elevation={0} sx={card}>
          <CardContent>
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap' }}>
              <FingerprintRoundedIcon color="primary" />
              <Typography component="h2" variant="h6" sx={{ flex: 1 }}>通行密钥</Typography>
              <Chip size="small" label={`${passkeys.length} 把`} />
            </Box>
            <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
              使用系统指纹、面容、PIN 或硬件安全密钥登录。密码始终保留，作为恢复手段。
            </Typography>
            {passkeys.length === 0 ? (
              <Alert severity="info" sx={{ mt: 2 }}>还没有注册通行密钥。建议在手机或电脑上添加一把。</Alert>
            ) : (
              <Stack divider={<Divider flexItem />} sx={{ mt: 2 }}>
                {passkeys.map((item) => (
                  <Box key={item.id} sx={{ display: 'flex', alignItems: 'center', gap: 1, py: 1 }}>
                    <FingerprintRoundedIcon color="primary" fontSize="small" />
                    <Box sx={{ flex: 1, minWidth: 0 }}>
                      <Typography variant="body2" noWrap>{item.label}</Typography>
                      <Typography variant="caption" color="text.secondary">添加于 {formatDate(item.createdAt)}</Typography>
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
              <TextField label="名称（可选）" value={passkeyLabel} onChange={(event) => setPasskeyLabel(event.target.value)}
                sx={{ flex: '1 1 180px' }} />
              <Button variant="contained" startIcon={<FingerprintRoundedIcon />} onClick={() => void addPasskey()}
                disabled={busy !== null || !passkeysSupported()}>
                {busy === 'passkey-add' ? '等待验证…' : '添加通行密钥'}
              </Button>
            </Box>
            {!passkeysSupported() && (
              <Typography variant="caption" color="error" display="block" sx={{ mt: 1 }}>
                当前浏览器不支持 WebAuthn（需要 HTTPS 与支持的浏览器）
              </Typography>
            )}
          </CardContent>
        </Card>

        <Card component="section" elevation={0} sx={card}>
          <CardContent>
            <Stack direction="row" spacing={1} alignItems="center">
              <DevicesRoundedIcon color="primary" />
              <Typography component="h2" variant="h6">会话</Typography>
            </Stack>
            <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
              如果怀疑密码泄露，可以退出除当前设备以外的所有会话。修改密码也会自动执行。
            </Typography>
            <Button sx={{ mt: 1.5 }} variant="outlined" onClick={() => void revokeOthers()} disabled={busy !== null}>
              退出其他会话
            </Button>
          </CardContent>
        </Card>
      </Stack>

      <Dialog open={Boolean(pendingPasskey)} onClose={() => busy === null && setPendingPasskey(null)}
        fullWidth maxWidth="xs" aria-labelledby="remove-passkey-title">
        <DialogTitle id="remove-passkey-title">删除通行密钥</DialogTitle>
        <DialogContent>
          <DialogContentText sx={{ overflowWrap: 'anywhere' }}>
            确定要删除「{pendingPasskey?.label}」吗？
          </DialogContentText>
        </DialogContent>
        <DialogActions>
          <Button autoFocus onClick={() => setPendingPasskey(null)} disabled={busy !== null}>取消</Button>
          <Button variant="contained" color="error" onClick={() => void removePasskey()} disabled={busy !== null}>删除</Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}
