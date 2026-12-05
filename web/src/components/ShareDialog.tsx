import { Alert, Button, Dialog, DialogActions, DialogContent, DialogTitle, MenuItem, Stack, TextField, Typography } from '@mui/material';
import { useId, useState } from 'react';
import { Link } from 'react-router-dom';
import { ApiError, sharingApi } from '../api';
import type { Entry, Share } from '../types';
import { formatDate, shareUrl } from '../util';
import CopyField from './ui/CopyField';

export default function ShareDialog({ entry, path, onClose }: { entry: Entry; path: string; onClose: () => void }) {
  const titleId = useId();
  const directory = entry.type === 'folder';
  const [days, setDays] = useState(7);
  const [password, setPassword] = useState('');
  const [link, setLink] = useState<Share | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const url = link ? new URL(shareUrl(link.id), window.location.origin).href : '';

  const create = async () => {
    setBusy(true);
    setError('');
    try {
      const details = { path, days, ...(password && { password }) };
      setLink(
        await sharingApi.create(entry.type === 'folder' ? { ...details, kind: 'directory' } : { ...details, version: entry.version ?? '' }),
      );
      setPassword('');
    } catch (cause) {
      setError(
        cause instanceof ApiError && cause.code === 'SOURCE_CHANGED' ? '分享目标已变更，请刷新后重新选择。' : '创建分享失败，请重试。',
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open
      onClose={() => !busy && onClose()}
      fullWidth
      maxWidth="xs"
      aria-labelledby={titleId}
      slotProps={{ paper: { 'aria-busy': busy } }}
    >
      <DialogTitle id={titleId}>{directory ? '分享文件夹' : '分享文件'}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ pt: 0.5 }}>
          <Typography sx={{ overflowWrap: 'anywhere' }}>{entry.name}</Typography>
          {link ? (
            <>
              <Typography variant="body2" color="text.secondary">
                有效至 {formatDate(link.expiresAt)}
                {link.passwordProtected && '，已启用密码保护'}
              </Typography>
              <CopyField
                label="分享链接"
                value={url}
                copyLabel="复制链接"
                copiedLabel="已复制"
                onCopied={() => setError('')}
                onError={() => setError('无法访问剪贴板，可以手动复制链接。')}
              />
            </>
          ) : (
            <>
              <Typography variant="body2" color="text.secondary">
                {directory
                  ? '持有链接的人可以浏览此文件夹并下载文件。之后新增、移入或覆盖的文件也会出现在分享中。'
                  : '持有链接的人可预览和下载这个文件。'}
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
        {!link && (
          <Button variant="contained" loading={busy} onClick={() => void create()} disabled={busy}>
            {busy ? '正在创建…' : '创建链接'}
          </Button>
        )}
      </DialogActions>
    </Dialog>
  );
}
