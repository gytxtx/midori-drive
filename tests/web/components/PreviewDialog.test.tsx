import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import PreviewDialog from '@/components/PreviewDialog';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('PreviewDialog CSV table', () => {
  it('renders CSV rows with MUI table semantics and can switch to raw text', async () => {
    const user = userEvent.setup();
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('名称,数量\n苹果,3')));

    render(<PreviewDialog file={{ name: 'data.csv', size: 24, contentType: 'text/csv' }} onClose={vi.fn()} />);

    const table = await screen.findByRole('table', { name: 'CSV 表格' });
    expect(table).toBeInTheDocument();
    expect(screen.getByRole('cell', { name: '名称' })).toBeInTheDocument();
    expect(screen.getByRole('cell', { name: '苹果' })).toBeInTheDocument();
    expect(screen.getByRole('cell', { name: '3' })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '原文' }));
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
    expect(screen.getByText(/名称,数量/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '表格' })).toBeInTheDocument();
  });

  it('localizes network failures and hides the raw fetch message', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('Failed to fetch')));

    render(<PreviewDialog file={{ name: 'notes.txt', size: 12, contentType: 'text/plain' }} onClose={vi.fn()} />);

    expect(await screen.findByText('预览加载失败，请检查网络后重试')).toBeInTheDocument();
    expect(screen.queryByText('Failed to fetch')).not.toBeInTheDocument();
    expect(consoleError).toHaveBeenCalled();
    consoleError.mockRestore();
  });

  it('maps a server error code to the shared Chinese message', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({ error: 'FILE_NOT_FOUND' }), { status: 404 })));

    render(<PreviewDialog file={{ name: 'notes.txt', size: 12, contentType: 'text/plain' }} onClose={vi.fn()} />);

    expect(await screen.findByText('文件不存在或已被删除。')).toBeInTheDocument();
    consoleError.mockRestore();
  });
});
