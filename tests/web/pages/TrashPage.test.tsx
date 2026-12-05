import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { expect, it, vi } from 'vitest';
import { ApiError } from '@/api';
import TrashPage from '@/pages/activity/TrashPage';
import { formatBytes, formatDate } from '@/util';

const mocks = vi.hoisted(() => ({ api: vi.fn(), restore: vi.fn(), clear: vi.fn() }));

vi.mock('@/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api')>();
  return { ...actual, api: mocks.api, trashApi: { restore: mocks.restore, clear: mocks.clear } };
});
vi.mock('@/session', () => ({ useSession: () => ({ session: { authenticated: true } }), hasPermission: () => false }));

it('lets the user pick another name after a restore conflict and confirms permanent clearing', async () => {
  const user = userEvent.setup();
  const item = { id: 'trash-id', path: 'r2/report.txt', size: 12, deletedAt: 1, expiresAt: 2, canRestore: true };
  mocks.api.mockImplementation(async (url: string) =>
    url === '/api/v1/private/trash' ? { owner: 'test', items: [item], cursor: null, bytes: 12, purging: 0 } : { entries: [], cursor: null },
  );
  mocks.restore.mockRejectedValueOnce(new ApiError(409, 'ALREADY_EXISTS')).mockResolvedValueOnce({ path: 'r2/restored.txt' });
  mocks.clear.mockResolvedValue({ pending: 0 });
  render(
    <MemoryRouter>
      <TrashPage />
    </MemoryRouter>,
  );

  const record = within(await screen.findByRole('listitem'));
  expect(record.getByText(formatBytes(item.size))).toBeVisible();
  expect(record.getByText(`删除于 ${formatDate(item.deletedAt)}`)).toBeVisible();
  expect(record.getByText(`到期于 ${formatDate(item.expiresAt)}`)).toBeVisible();
  await user.click(record.getByRole('button', { name: '恢复 r2/report.txt' }));
  const dialog = within(screen.getByRole('dialog', { name: '恢复文件' }));
  await user.click(dialog.getByRole('button', { name: '恢复' }));
  expect(await dialog.findByRole('alert')).toHaveTextContent('同名');
  await user.clear(dialog.getByRole('textbox', { name: '文件名' }));
  await user.type(dialog.getByRole('textbox', { name: '文件名' }), 'restored.txt');
  await user.click(dialog.getByRole('button', { name: '恢复' }));
  expect(await screen.findByText('已恢复到 r2/restored.txt')).toBeInTheDocument();
  expect(mocks.restore).toHaveBeenLastCalledWith(item.id, { name: 'restored.txt' }, undefined);

  await user.click(screen.getByRole('button', { name: '清空回收站' }));
  expect(mocks.clear).not.toHaveBeenCalled();
  await user.click(within(screen.getByRole('dialog', { name: '清空回收站？' })).getByRole('button', { name: '永久清空' }));
  expect(await screen.findByText('回收站已清空。')).toBeInTheDocument();
});
