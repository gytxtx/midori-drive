import DeleteOutlineRoundedIcon from '@mui/icons-material/DeleteOutlineRounded';
import DevicesRoundedIcon from '@mui/icons-material/DevicesRounded';
import FingerprintRoundedIcon from '@mui/icons-material/FingerprintRounded';
import KeyRoundedIcon from '@mui/icons-material/KeyRounded';
import LogoutRoundedIcon from '@mui/icons-material/LogoutRounded';
import PersonOutlineRoundedIcon from '@mui/icons-material/PersonOutlineRounded';
import {
  Alert,
  Box,
  Button,
  Card,
  CardContent,
  CircularProgress,
  Divider,
  IconButton,
  Stack,
  TextField,
  Tooltip,
  Typography,
} from '@mui/material';
import { useEffect, useState } from 'react';
import { Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import { deleteJson, postJson, putJson } from '../api';
import ConfirmDialog from '../components/ui/ConfirmDialog';
import PageHeader from '../components/ui/PageHeader';
import StatusChip from '../components/ui/StatusChip';
import { useConfig } from '../config';
import { errorMessage } from '../errors';
import { passkeysSupported, registerPasskey } from '../passkeys';
import { announceLogout, useSession } from '../session';
import type { PasskeyInfo } from '../types';
import { formatDate } from '../util';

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

  if (!ready) {
    return (
      <Box sx={{ p: 4, display: 'grid', placeItems: 'center' }}>
        <CircularProgress size={28} aria-label="正在验证登录状态" />
      </Box>
    );
  }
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
    <Box
      sx={{
        maxWidth: 880,
        mx: 'auto',
        px: { xs: 2, md: 3 },
        pt: { xs: 1.5, md: 2.5 },
        pb: { xs: 'calc(88px + env(safe-area-inset-bottom))', md: 5 },
      }}
    >
      <Stack spacing={2.5}>
        <PageHeader
          title="个人账号与安全"
          subtitle={`已登录为 ${session.username}`}
          badge={
            <StatusChip
              label={session.role === 'administrator' ? '管理员' : '成员'}
              tone={session.role === 'administrator' ? 'primary' : 'neutral'}
            />
          }
          actions={
            <Button variant="outlined" startIcon={<LogoutRoundedIcon />} onClick={() => void logout()} disabled={busy !== null}>
              退出登录
            </Button>
          }
        />

        {forced && <Alert severity="warning">管理员已重置你的密码，请先设置新密码再继续使用。</Alert>}
        {error && (
          <Alert severity="error" onClose={() => setError(null)}>
            {error}
          </Alert>
        )}
        {notice && (
          <Alert severity="success" onClose={() => setNotice(null)}>
            {notice}
          </Alert>
        )}

        <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: '1fr', md: '1fr 1fr' }, alignItems: 'start' }}>
          <Card component="section">
            <CardContent sx={{ p: 3 }}>
              <Stack direction="row" spacing={1} alignItems="center">
                <PersonOutlineRoundedIcon color="primary" />
                <Typography component="h2" variant="h6">
                  基本资料
                </Typography>
              </Stack>
              <Stack spacing={2} sx={{ mt: 2 }}>
                <TextField
                  label="用户名"
                  value={session.username ?? ''}
                  slotProps={{ input: { readOnly: true } }}
                  helperText="用户名用于登录，创建后不可修改"
                />
                <TextField
                  label="显示名"
                  value={displayName}
                  onChange={(event) => setDisplayName(event.target.value)}
                  helperText="留空则显示用户名"
                />
                <Box>
                  <Button variant="contained" onClick={() => void saveProfile()} disabled={busy !== null}>
                    保存资料
                  </Button>
                </Box>
              </Stack>
            </CardContent>
          </Card>

          <Card component="section">
            <CardContent sx={{ p: 3 }}>
              <Stack direction="row" spacing={1} alignItems="center">
                <KeyRoundedIcon color="primary" />
                <Typography component="h2" variant="h6">
                  修改密码
                </Typography>
              </Stack>
              <Stack spacing={2} sx={{ mt: 2 }}>
                <TextField
                  label="当前密码"
                  type="password"
                  value={currentPassword}
                  onChange={(event) => setCurrentPassword(event.target.value)}
                  autoComplete="current-password"
                />
                <TextField
                  label="新密码"
                  type="password"
                  value={newPassword}
                  onChange={(event) => setNewPassword(event.target.value)}
                  autoComplete="new-password"
                  helperText={`至少 ${passwordMinLength} 个字符`}
                />
                <TextField
                  label="确认新密码"
                  type="password"
                  value={confirmPassword}
                  onChange={(event) => setConfirmPassword(event.target.value)}
                  autoComplete="new-password"
                />
                <Box>
                  <Button
                    variant="contained"
                    onClick={() => void changePassword()}
                    disabled={busy !== null || !currentPassword || newPassword.length < passwordMinLength || !confirmPassword}
                  >
                    更新密码
                  </Button>
                </Box>
              </Stack>
            </CardContent>
          </Card>
        </Box>

        <Card component="section">
          <CardContent sx={{ p: 3 }}>
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap' }}>
              <FingerprintRoundedIcon color="primary" />
              <Typography component="h2" variant="h6" sx={{ flex: 1 }}>
                通行密钥
              </Typography>
              <StatusChip label={`${passkeys.length} 把`} tone={passkeys.length > 0 ? 'primary' : 'neutral'} />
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
                  <Box key={item.id} sx={{ display: 'flex', alignItems: 'center', gap: 1.5, py: 1 }}>
                    <FingerprintRoundedIcon color="primary" fontSize="small" />
                    <Box sx={{ flex: 1, minWidth: 0 }}>
                      <Typography variant="body2" fontWeight={500} noWrap>
                        {item.label}
                      </Typography>
                      <Typography variant="caption" color="text.secondary" className="md-tabular">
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
            <Box sx={{ display: 'flex', gap: 1, mt: 2, flexWrap: 'wrap', alignItems: 'center' }}>
              <TextField
                size="small"
                label="名称（可选）"
                value={passkeyLabel}
                onChange={(event) => setPasskeyLabel(event.target.value)}
                sx={{ flex: '1 1 200px', maxWidth: 320 }}
              />
              <Button
                variant="contained"
                startIcon={<FingerprintRoundedIcon />}
                onClick={() => void addPasskey()}
                disabled={busy !== null || !passkeysSupported()}
              >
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

        <Card component="section">
          <CardContent sx={{ p: 3 }}>
            <Stack direction="row" spacing={1} alignItems="center">
              <DevicesRoundedIcon color="primary" />
              <Typography component="h2" variant="h6">
                设备会话
              </Typography>
            </Stack>
            <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
              如果怀疑密码泄露，可以退出除当前设备以外的所有会话。修改密码也会自动执行。
            </Typography>
            <Button sx={{ mt: 2 }} variant="outlined" onClick={() => void revokeOthers()} disabled={busy !== null}>
              退出其他会话
            </Button>
          </CardContent>
        </Card>
      </Stack>

      <ConfirmDialog
        open={Boolean(pendingPasskey)}
        title="删除通行密钥"
        description={`确定要删除「${pendingPasskey?.label ?? ''}」吗？`}
        confirmLabel="删除"
        danger
        busy={busy !== null}
        onClose={() => setPendingPasskey(null)}
        onConfirm={() => void removePasskey()}
      />
    </Box>
  );
}
