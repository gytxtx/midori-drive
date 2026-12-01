import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { storageApi } from '@/api';
import DownloadSettingsSection from '@/pages/storage/DownloadSettingsSection';
import { DEFAULT_DOWNLOAD_SETTINGS } from '../../../shared/api';

vi.mock('@/api', () => ({ storageApi: { downloadSettings: vi.fn(), saveDownloadSettings: vi.fn() } }));

it('saves the download scopes, size threshold and link expiry from the storage form', async () => {
  const user = userEvent.setup();
  vi.mocked(storageApi.downloadSettings).mockResolvedValue(DEFAULT_DOWNLOAD_SETTINGS);
  vi.mocked(storageApi.saveDownloadSettings).mockImplementation(async (settings) => settings);
  render(<DownloadSettingsSection />);

  await user.click(await screen.findByRole('checkbox', { name: '允许私有区直连下载' }));
  const threshold = screen.getByRole('spinbutton', { name: /最小文件大小/ });
  const expiry = screen.getByRole('spinbutton', { name: /直链有效期/ });
  await user.clear(threshold);
  await user.type(threshold, '1024');
  await user.clear(expiry);
  await user.type(expiry, '90');
  await user.click(screen.getByRole('button', { name: '保存下载设置' }));

  expect(await screen.findByText('下载设置已保存。')).toBeInTheDocument();
  expect(storageApi.saveDownloadSettings).toHaveBeenCalledWith({
    privateDirect: true,
    shareDirect: false,
    minimumMiB: 1024,
    expirySeconds: 90,
  });
});
