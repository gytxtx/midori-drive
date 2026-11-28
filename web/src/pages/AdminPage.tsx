import { useState } from 'react';
import {
  Alert,
  Box,
  Button,
  Card,
  CardContent,
  Chip,
  CircularProgress,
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
import AdminPanelSettingsRoundedIcon from '@mui/icons-material/AdminPanelSettingsRounded';
import { Link } from 'react-router-dom';
import { deleteJson, postJson } from '../api';
import { useSession } from '../session';
import { loginWithPasskey, passkeysSupported, registerPasskey } from '../passkeys';
import Uploader from '../components/Uploader';
import { formatDate } from '../util';

export default function AdminPage() {
  const { session, refresh } = useSession();
  const [username, setUsername] = useState('admin');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [passkeyBusy, setPasskeyBusy] = useState(false);
  const [passkeyLabel, setPasskeyLabel] = useState('');
  const [notice, setNotice] = useState<string | null>(null);

  const login = async () => {
    setLoading(true);
    setError(null);
    try {
      await postJson('/api/admin/login', { username, password });
      setPassword('');
      await refresh();
      setNotice('登录成功');
    } catch (err) {
      setError(err instanceof Error ? err.message : '登录失败');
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
      setError(err instanceof Error ? err.message : '通行密钥登录失败');
    } finally {
      setLoading(false);
    }
  };

  const logout = async () => {
    try {
      await postJson('/api/admin/logout');
    } finally {
      await refresh();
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
      setError(err instanceof Error ? err.message : '添加通行密钥失败');
    } finally {
      setPasskeyBusy(false);
    }
  };

  const removePasskey = async (id: string) => {
    if (!window.confirm('删除这把通行密钥？')) return;
    try {
      await deleteJson(`/api/admin/passkey/${encodeURIComponent(id)}`);
      await refresh();
      setNotice('已删除通行密钥');
    } catch (err) {
      setError(err instanceof Error ? err.message : '删除失败');
    }
  };

  if (!session.authenticated) {
    return (
      <Card variant="outlined" sx={{ maxWidth: 430, mx: 'auto', mt: { xs: 1, sm: 6 }, borderRadius: 4 }}>
        <CardContent sx={{ p: { xs: 2.5, sm: 3.5 } }}>
          <Stack spacing={2}>
            <Box sx={{ textAlign: 'center' }}>
              <AdminPanelSettingsRoundedIcon sx={{ fontSize: 42, color: 'primary.main' }} />
              <Typography variant="h5" sx={{ mt: 0.5 }}>
                管理员登录
              </Typography>
              <Typography variant="body2" color="text.secondary">
                访客无需登录；只有管理员可以上传和修改文件
              </Typography>
            </Box>
            <TextField
              label="用户名"
              value={username}
              onChange={(event) => setUsername(event.target.value)}
              autoComplete="username"
              fullWidth
            />
            <TextField
              label="密码"
              type="password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') void login();
              }}
              autoComplete="current-password"
              fullWidth
            />
            {error && <Alert severity="error">{error}</Alert>}
            <Button variant="contained" onClick={login} disabled={loading || !password}>
              {loading ? <CircularProgress size={20} color="inherit" /> : '登录'}
            </Button>
            {Boolean(session.passkeyCount) && (
              <Button
                variant="outlined"
                startIcon={<FingerprintRoundedIcon />}
                onClick={passkeyLogin}
                disabled={loading}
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
    );
  }

  const passkeys = session.passkeys ?? [];

  return (
    <Stack spacing={2}>
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 2, flexWrap: 'wrap' }}>
        <Box sx={{ flex: 1 }}>
          <Typography variant="h4">管理面板</Typography>
          <Typography variant="body2" color="text.secondary">
            已登录为 {session.username}
          </Typography>
        </Box>
        <Button variant="outlined" startIcon={<LogoutRoundedIcon />} onClick={logout}>
          退出登录
        </Button>
      </Box>

      {error && <Alert severity="error" onClose={() => setError(null)}>{error}</Alert>}
      {notice && <Alert severity="success" onClose={() => setNotice(null)}>{notice}</Alert>}

      <Card variant="outlined" sx={{ borderRadius: 4 }}>
        <CardContent>
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap' }}>
            <Typography variant="h6" sx={{ flex: 1 }}>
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
                    <IconButton size="small" onClick={() => removePasskey(item.id)} aria-label="删除通行密钥">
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
      </Card>

      <Card variant="outlined" sx={{ borderRadius: 4 }}>
        <CardContent>
          <Typography variant="h6">上传</Typography>
          <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5, mb: 2 }}>
            文件只会写入桶的 public/ 前缀；同一时间最多 2 个分片并发。
          </Typography>
          <Uploader path="" onUploaded={() => undefined} />
        </CardContent>
      </Card>

      <Card variant="outlined" sx={{ borderRadius: 4 }}>
        <CardContent>
          <Typography variant="h6">文件管理</Typography>
          <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
            删除文件、新建文件夹、上传到子目录，都在文件浏览页完成。
          </Typography>
          <Button component={Link} to="/" sx={{ mt: 1.5 }} variant="outlined">
            前往文件页
          </Button>
        </CardContent>
      </Card>

      <Typography variant="caption" color="text.secondary" textAlign="center">
        会话有效期 7 天 · 登录与上传接口按 IP 限流
      </Typography>
    </Stack>
  );
}
