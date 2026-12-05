import DeleteOutlineRoundedIcon from '@mui/icons-material/DeleteOutlineRounded';
import DevicesRoundedIcon from '@mui/icons-material/DevicesRounded';
import FingerprintRoundedIcon from '@mui/icons-material/FingerprintRounded';
import KeyRoundedIcon from '@mui/icons-material/KeyRounded';
import LogoutRoundedIcon from '@mui/icons-material/LogoutRounded';
import PersonOutlineRoundedIcon from '@mui/icons-material/PersonOutlineRounded';
import { Alert, Box, Button, IconButton, Stack, TextField, Tooltip, Typography } from '@mui/material';
import { useEffect, useState } from 'react';
import { Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import { apiRoutes } from '../../../shared/api';
import { accountApi, deleteJson } from '../api';
import ConfirmDialog from '../components/ui/ConfirmDialog';
import EmptyState from '../components/ui/EmptyState';
import LoadingState from '../components/ui/LoadingState';
import PageContainer from '../components/ui/PageContainer';
import PageHeader from '../components/ui/PageHeader';
import SectionCard from '../components/ui/SectionCard';
import StatusChip from '../components/ui/StatusChip';
import { useConfig } from '../config';
import { errorMessage } from '../errors';
import { passkeysSupported, registerPasskey } from '../passkeys';
import { announceLogout, useSession } from '../session';
import { mdRadius, mdSurface } from '../theme';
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
    return <LoadingState p={4} label="正在验证登录状态" />;
  }
  if (!session.authenticated) return <Navigate to="/login?next=/account" replace />;

  const saveProfile = async () => {
    setBusy('profile');
    setError(null);
    setNotice(null);
    try {
      await accountApi.update(displayName.trim() || null);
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
      await accountApi.changePassword(currentPassword, newPassword);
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
      await deleteJson(apiRoutes.passkey(pendingPasskey.id));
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
      await accountApi.revokeOtherSessions();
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
      await accountApi.logout();
      announceLogout();
      await refresh();
      navigate('/login', { replace: true });
    } finally {
      setBusy(null);
    }
  };

  const passkeys = session.passkeys ?? [];

  return (
    <PageContainer maxWidth={880}>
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

      <Box
        sx={{
          display: 'grid',
          gap: 2,
          gridTemplateColumns: { xs: 'minmax(0, 1fr)', md: 'repeat(2, minmax(0, 1fr))' },
          alignItems: 'start',
        }}
      >
        <SectionCard title="基本资料" icon={<PersonOutlineRoundedIcon color="primary" />}>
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
              <Button variant="tonal" onClick={() => void saveProfile()} disabled={busy !== null} aria-busy={busy === 'profile'}>
                保存资料
              </Button>
            </Box>
          </Stack>
        </SectionCard>

        <SectionCard title="修改密码" icon={<KeyRoundedIcon color="primary" />}>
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
        </SectionCard>
      </Box>

      <SectionCard
        title="通行密钥"
        icon={<FingerprintRoundedIcon color="primary" />}
        actions={<StatusChip label={`${passkeys.length} 把`} tone={passkeys.length > 0 ? 'primary' : 'neutral'} />}
      >
        <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
          使用系统指纹、面容、PIN 或硬件安全密钥登录。密码始终保留，作为恢复手段。
        </Typography>
        {passkeys.length === 0 ? (
          <EmptyState compact icon={<FingerprintRoundedIcon />} title="还没有注册通行密钥" description="建议在手机或电脑上添加一把。" />
        ) : (
          <Stack spacing={1} sx={{ mt: 2 }}>
            {passkeys.map((item) => (
              <Box
                key={item.id}
                sx={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 1.5,
                  px: 1.5,
                  py: 0.5,
                  borderRadius: mdRadius.control,
                  bgcolor: mdSurface.card,
                }}
              >
                <FingerprintRoundedIcon color="primary" fontSize="small" />
                <Box sx={{ flex: 1, minWidth: 0 }}>
                  <Typography variant="body2" noWrap sx={{ fontWeight: 500 }}>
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
            variant="tonal"
            aria-busy={busy === 'passkey-add'}
            startIcon={<FingerprintRoundedIcon />}
            onClick={() => void addPasskey()}
            disabled={busy !== null || !passkeysSupported()}
          >
            {busy === 'passkey-add' ? '等待验证…' : '添加通行密钥'}
          </Button>
        </Box>
        {!passkeysSupported() && (
          <Typography variant="caption" color="error" sx={{ display: 'block', mt: 1 }}>
            当前浏览器不支持 WebAuthn（需要 HTTPS 与支持的浏览器）
          </Typography>
        )}
      </SectionCard>

      <SectionCard title="设备会话" icon={<DevicesRoundedIcon color="primary" />}>
        <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
          如果怀疑密码泄露，可以退出除当前设备以外的所有会话。修改密码也会自动执行。
        </Typography>
        <Button sx={{ mt: 2 }} variant="outlined" onClick={() => void revokeOthers()} disabled={busy !== null}>
          退出其他会话
        </Button>
      </SectionCard>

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
    </PageContainer>
  );
}
