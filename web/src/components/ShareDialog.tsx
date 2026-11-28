import { Alert, Button, Dialog, DialogActions, DialogContent, DialogTitle, MenuItem, Stack, TextField, Typography } from '@mui/material';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { ApiError, postJson } from '../api';
import type { FileEntry, Share } from '../types';
import { formatDate, shareUrl } from '../util';

export default function ShareDialog({ file, path, onClose }: { file: FileEntry; path: string; onClose: () => void }) {
  const [days, setDays] = useState(7);
  const [password, setPassword] = useState('');
  const [link, setLink] = useState<Share | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);
  const url = link ? new URL(shareUrl(link.id), window.location.origin).href : '';

  const create = async () => {
    setBusy(true);
    setError('');
    try {
      setLink(await postJson<Share>('/api/shares', { path, version: file.version, days, password: password || undefined }));
      setPassword('');
    } catch (cause) {
      setError(
        cause instanceof ApiError && cause.code === 'SOURCE_CHANGED' ? '文件已变更，请刷新目录后重新选择。' : '创建分享失败，请重试。',
      );
    } finally {
      setBusy(false);
    }
  };

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setError('');
    } catch {
      setError('无法访问剪贴板，可以手动复制链接。');
    }
  };

  return (
    <Dialog open onClose={() => !busy && onClose()} fullWidth maxWidth="xs" aria-labelledby="share-dialog-title">
      <DialogTitle id="share-dialog-title">分享文件</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ pt: 0.5 }}>
          <Typography sx={{ overflowWrap: 'anywhere' }}>{file.name}</Typography>
          {link ? (
            <>
              <Typography variant="body2" color="text.secondary">
                有效至 {formatDate(link.expiresAt)}
                {link.passwordProtected && '，已启用密码保护'}
              </Typography>
              <TextField
                label="分享链接"
                value={url}
                slotProps={{ input: { readOnly: true } }}
                onFocus={(event) => event.target.select()}
                fullWidth
              />
            </>
          ) : (
            <>
              <Typography variant="body2" color="text.secondary">
                持有链接的人可预览和下载这个文件。
              </Typography>
              <TextField select label="有效期" value={days} onChange={(event) => setDays(Number(event.target.value))}>
                {[1, 7, 30].map((value) => (
                  <MenuItem key={value} value={value}>
                    {value} 天
                  </MenuItem>
                ))}
              </TextField>
              <TextField
                label="分享密码（可选）"
                type="password"
                autoComplete="new-password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                disabled={busy}
                slotProps={{ htmlInput: { maxLength: 128 } }}
              />
            </>
          )}
          {error && <Alert severity="error">{error}</Alert>}
        </Stack>
      </DialogContent>
      <DialogActions sx={{ flexWrap: 'wrap' }}>
        {link && (
          <Button component={Link} to="/shares">
            我的分享
          </Button>
        )}
        <Button onClick={onClose} disabled={busy}>
          {link ? '完成' : '取消'}
        </Button>
        {link ? (
          <Button variant="contained" onClick={() => void copy()}>
            {copied ? '已复制' : '复制链接'}
          </Button>
        ) : (
          <Button variant="contained" onClick={() => void create()} disabled={busy}>
            {busy ? '正在创建…' : '创建链接'}
          </Button>
        )}
      </DialogActions>
    </Dialog>
  );
}
