import DownloadRoundedIcon from '@mui/icons-material/DownloadRounded';
import { Alert, Button, Checkbox, CircularProgress, FormControlLabel, FormGroup, Stack, TextField, Typography } from '@mui/material';
import { type FormEvent, useCallback, useEffect, useState } from 'react';
import { DOWNLOAD_SETTINGS_LIMITS, type DownloadSettings } from '../../../../shared/api';
import { storageApi } from '../../api';
import ErrorAlert from '../../components/ui/ErrorAlert';
import LoadingState from '../../components/ui/LoadingState';
import SectionCard from '../../components/ui/SectionCard';
import { errorMessage } from '../../errors';

export default function DownloadSettingsSection() {
  const [settings, setSettings] = useState<DownloadSettings | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ severity: 'success' | 'error'; text: string } | null>(null);

  const load = useCallback(async (signal?: AbortSignal) => {
    setLoading(true);
    setNotice(null);
    try {
      const data = await storageApi.downloadSettings(signal);
      if (!signal?.aborted) setSettings(data);
    } catch (error) {
      if (!signal?.aborted) setNotice({ severity: 'error', text: errorMessage(error, '无法加载下载设置。') });
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [load]);

  const save = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!settings || busy) return;
    setBusy(true);
    setNotice(null);
    try {
      setSettings(await storageApi.saveDownloadSettings(settings));
      setNotice({ severity: 'success', text: '下载设置已保存。' });
    } catch (error) {
      setNotice({ severity: 'error', text: errorMessage(error, '无法保存下载设置。') });
    } finally {
      setBusy(false);
    }
  };

  return (
    <SectionCard title="大文件直连下载" icon={<DownloadRoundedIcon color="primary" />}>
      {loading ? (
        <LoadingState minHeight={100} label="正在加载下载设置" />
      ) : settings ? (
        <Stack component="form" onSubmit={save} spacing={2} sx={{ mt: 1.5 }}>
          <Typography variant="body2" color="text.secondary">
            达到阈值的新上传文件可在权限校验后从存储直接下载。原生 R2 需要配置只读签名凭证。
          </Typography>
          <FormGroup>
            <FormControlLabel
              control={
                <Checkbox
                  checked={settings.privateDirect}
                  onChange={(_, checked) => setSettings({ ...settings, privateDirect: checked })}
                />
              }
              label="允许私有区直连下载"
              disabled={busy}
            />
            <FormControlLabel
              control={
                <Checkbox checked={settings.shareDirect} onChange={(_, checked) => setSettings({ ...settings, shareDirect: checked })} />
              }
              label="允许分享链接直连下载"
              disabled={busy}
            />
          </FormGroup>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
            <TextField
              label="最小文件大小（MiB）"
              type="number"
              required
              value={settings.minimumMiB || ''}
              disabled={busy}
              slotProps={{ htmlInput: { ...DOWNLOAD_SETTINGS_LIMITS.minimumMiB, step: 1 } }}
              onChange={(event) => setSettings({ ...settings, minimumMiB: Number(event.target.value) })}
            />
            <TextField
              label="直链有效期（秒）"
              type="number"
              required
              value={settings.expirySeconds || ''}
              disabled={busy}
              slotProps={{ htmlInput: { ...DOWNLOAD_SETTINGS_LIMITS.expirySeconds, step: 1 } }}
              onChange={(event) => setSettings({ ...settings, expirySeconds: Number(event.target.value) })}
            />
          </Stack>
          <Typography variant="body2" color="text.secondary">
            关闭直连或撤销分享后，已签发的直链可能在到期前仍有效。
          </Typography>
          {notice && <Alert severity={notice.severity}>{notice.text}</Alert>}
          <Button
            type="submit"
            variant="contained"
            aria-busy={busy}
            disabled={busy}
            sx={{ alignSelf: 'flex-start' }}
            startIcon={busy ? <CircularProgress size={16} color="inherit" /> : undefined}
          >
            保存下载设置
          </Button>
        </Stack>
      ) : (
        <ErrorAlert sx={{ mt: 2 }} onRetry={() => void load()}>
          {notice?.text ?? '无法加载下载设置。'}
        </ErrorAlert>
      )}
    </SectionCard>
  );
}
