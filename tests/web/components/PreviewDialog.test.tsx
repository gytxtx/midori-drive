import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import PreviewDialog from '@/components/PreviewDialog';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('PreviewDialog mobile layout', () => {
  beforeEach(() => {
    vi.spyOn(window, 'matchMedia').mockImplementation((query) => ({
      matches: query.includes('max-width') && !query.includes('min-width'),
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }));
  });

  it('keeps the close control outside the horizontally scrollable action toolbar', () => {
    render(<PreviewDialog file={{ name: 'a-very-long-image-name.jpg', size: 12, contentType: 'image/jpeg' }} onClose={vi.fn()} />);

    const dialog = screen.getByRole('dialog', { name: 'a-very-long-image-name.jpg' });
    const toolbar = screen.getByRole('toolbar', { name: '预览操作' });
    const close = screen.getByRole('button', { name: '关闭预览' });

    expect(toolbar).toHaveStyle({ overflowX: 'auto' });
    expect(close).toHaveStyle({ width: '44px', height: '44px' });
    expect(toolbar).not.toContainElement(close);
    expect(document.head.textContent).toContain('overflow-y:hidden');
    expect(document.head.textContent).toContain('padding-bottom:calc(12px + env(safe-area-inset-bottom, 0px))');
    expect(screen.getByRole('img', { name: 'a-very-long-image-name.jpg' })).toHaveStyle({ maxHeight: '100%' });
  });

  it('uses flexible inline media heights and keeps PDF inside the available space', () => {
    const { rerender } = render(<PreviewDialog file={{ name: 'clip.mp4', size: 12, contentType: 'video/mp4' }} onClose={vi.fn()} />);

    const video = document.querySelector('video');
    expect(video).toHaveAttribute('playsinline');
    expect(video).toHaveStyle({ maxHeight: '100%', objectFit: 'contain' });

    rerender(<PreviewDialog file={{ name: 'manual.pdf', size: 12, contentType: 'application/pdf' }} onClose={vi.fn()} />);
    expect(document.querySelector('iframe')).toHaveStyle({ height: '100%' });
  });

  it('scrolls long text and wide CSV tables inside the viewer', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('列标题,另一个很长的列标题\n内容,内容')));
    const { rerender } = render(<PreviewDialog file={{ name: 'notes.txt', size: 20, contentType: 'text/plain' }} onClose={vi.fn()} />);

    const pre = (await screen.findByText(/列标题/)).closest('pre');
    expect(pre).toHaveStyle({ maxHeight: '100%', overflow: 'auto', wordBreak: 'break-word' });

    rerender(<PreviewDialog file={{ name: 'data.csv', size: 20, contentType: 'text/csv' }} onClose={vi.fn()} />);
    const table = await screen.findByRole('table', { name: 'CSV 表格' });
    expect(table.parentElement).toHaveStyle({ flex: '1 1 0%', minHeight: '0', minWidth: '0', overflow: 'auto' });
    expect(table.parentElement?.parentElement).toHaveStyle({ display: 'flex', flexDirection: 'column', flex: '1 1 0%' });
  });

  it('renders sanitized Markdown with independently scrollable wide content', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('# Title\n| A | B |\n| --- | --- |\n| 1 | 2 |')));
    render(<PreviewDialog file={{ name: 'readme.md', size: 40, contentType: 'text/markdown' }} onClose={vi.fn()} />);

    const heading = await screen.findByRole('heading', { name: 'Title' });
    const markdown = heading.parentElement;
    expect(markdown).toHaveStyle({ overflowY: 'auto', width: '100%', minWidth: '0', maxWidth: '840px' });
    expect(screen.getByRole('table')).toHaveStyle({ display: 'block', overflowX: 'auto' });
  });

  it('supports keyboard and button navigation without covering the close control', async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    const previous = vi.fn();
    const next = vi.fn();
    render(
      <PreviewDialog file={{ name: 'clip.mp4', size: 12, contentType: 'video/mp4' }} onClose={onClose} navigation={{ previous, next }} />,
    );

    await user.click(screen.getByRole('button', { name: '下一项' }));
    await user.keyboard('{ArrowLeft}');
    expect(next).toHaveBeenCalledOnce();
    expect(previous).toHaveBeenCalledOnce();
    await user.click(screen.getByRole('button', { name: '关闭预览' }));
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('shows a download hint instead of fetching oversized text', () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    render(<PreviewDialog file={{ name: 'large.txt', size: 1024 * 1024 + 1, contentType: 'text/plain' }} onClose={vi.fn()} />);

    expect(screen.getByText('文件超过 1 MB，请下载后查看')).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
  });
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
