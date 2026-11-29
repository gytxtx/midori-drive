import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ComponentProps } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import BrowseListing from '@/components/browse/BrowseListing';
import type { Entry } from '@/types';

const longName = `${'很长的文件名'.repeat(30)}.txt`;
const file: Entry = { type: 'file', name: longName, size: 12, modified: '2026-01-01T00:00:00Z', contentType: 'text/plain' };
const folder: Entry = { type: 'folder', name: '资料' };

function renderListing(overrides: Partial<ComponentProps<typeof BrowseListing>> = {}) {
  const props: ComponentProps<typeof BrowseListing> = {
    view: 'list',
    sort: 'name',
    order: 'asc',
    folderPlacement: 'first',
    folderOpenMode: 'double-click',
    touchSelectionMode: false,
    entries: [file],
    path: '',
    space: 'public',
    selected: new Set(),
    loading: false,
    loadingMore: false,
    privateSpace: false,
    cursor: null,
    displayLimit: 100,
    matchedCount: 1,
    publicPartial: false,
    filtered: false,
    atRoot: true,
    hasRootMount: true,
    canUpload: true,
    canManageStorage: false,
    readme: null,
    onOpen: vi.fn(),
    onSelect: vi.fn(),
    onToggleSelect: vi.fn(),
    onSelectRange: vi.fn(),
    onOpenMenu: vi.fn(),
    onContextMenu: vi.fn(),
    onClearFilters: vi.fn(),
    onSortChange: vi.fn(),
    onOrderChange: vi.fn(),
    onFolderPlacementChange: vi.fn(),
    onLoadMore: vi.fn(),
    ...overrides,
  };
  const view = render(
    <MemoryRouter>
      <BrowseListing {...props} />
    </MemoryRouter>,
  );
  return { ...props, ...view };
}

describe('BrowseListing boundaries', () => {
  it('keeps long names accessible and exposes touch selection without opening the entry', async () => {
    const user = userEvent.setup();
    const props = renderListing({ touchSelectionMode: true, selected: new Set([`file:${longName}`]) });

    const entry = screen.getByRole('button', { name: longName, pressed: true });
    expect(screen.getByTitle(longName)).toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: `取消选择 ${longName}` })).toBeChecked();
    await user.click(screen.getByRole('button', { name: `${longName} 更多操作` }));
    expect(props.onOpenMenu).toHaveBeenCalledWith(file, expect.any(HTMLElement));
    expect(props.onOpen).not.toHaveBeenCalled();
  });

  it('renders list skeletons without an empty state during the initial load', () => {
    renderListing({ loading: true, entries: [] });

    expect(screen.getByRole('table', { name: '文件列表' })).toHaveAttribute('aria-busy', 'true');
    expect(screen.getByRole('table', { name: '文件列表' }).querySelectorAll('tbody tr')).toHaveLength(5);
    expect(screen.queryByText('这个目录是空的')).not.toBeInTheDocument();
  });

  it('renders grid skeletons without interactive entries during the initial load', () => {
    renderListing({ view: 'grid', loading: true, entries: [] });

    expect(screen.queryByRole('table')).not.toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
    expect(screen.queryByText('这个目录是空的')).not.toBeInTheDocument();
  });

  it('leaves error rendering to the page-level alert instead of showing a false empty state', () => {
    renderListing({ entries: [], error: '目录加载失败' });

    expect(screen.queryByRole('table')).not.toBeInTheDocument();
    expect(screen.queryByText('这个目录是空的')).not.toBeInTheDocument();
  });

  it('offers a filter reset when no entries match', async () => {
    const user = userEvent.setup();
    const props = renderListing({ entries: [], filtered: true, matchedCount: 0 });

    expect(screen.getByText('没有匹配的项目')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '清除筛选' }));
    expect(props.onClearFilters).toHaveBeenCalledOnce();
  });

  it('distinguishes a partially scanned public directory from an empty directory', () => {
    renderListing({ entries: [], publicPartial: true, matchedCount: 0 });

    expect(screen.getByText('已扫描范围内暂无匹配')).toBeInTheDocument();
    expect(screen.queryByText('这个目录是空的')).not.toBeInTheDocument();
  });

  it('uses mobile-neutral upload guidance and a storage link for an unmounted root', () => {
    const { unmount } = renderListing({ view: 'grid', entries: [], hasRootMount: false, canManageStorage: true });
    expect(screen.getByText('此空间还没有挂载存储')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: '管理存储' })).toHaveAttribute('href', '/admin/storage');
    unmount();

    renderListing({ view: 'grid', entries: [] });
    expect(screen.getByText('拖拽文件或文件夹到此处，或点击「+ 新建」开始上传。')).toBeInTheDocument();
  });

  it('groups grid entries into folder and file sections without losing actions', async () => {
    const user = userEvent.setup();
    const props = renderListing({ view: 'grid', entries: [file, folder], matchedCount: 2 });

    expect(screen.getByRole('heading', { name: '文件夹' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: '文件' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: `打开文件 ${longName}` }));
    expect(props.onOpen).toHaveBeenCalledWith(file);
  });

  it.each([
    { privateSpace: false, cursor: 'next', matchedCount: 101 },
    { privateSpace: true, cursor: 'next', matchedCount: 1 },
  ])('loads more for public and private pagination (%o)', async ({ privateSpace, cursor, matchedCount }) => {
    const user = userEvent.setup();
    const props = renderListing({ privateSpace, cursor, matchedCount });

    await user.click(screen.getByRole('button', { name: '加载更多' }));
    expect(props.onLoadMore).toHaveBeenCalledOnce();
  });

  it('disables pagination and announces progress while more entries load', () => {
    renderListing({ cursor: 'next', matchedCount: 101, loadingMore: true });

    expect(screen.getByRole('status')).toHaveTextContent('正在加载…');
    expect(screen.getByRole('button', { name: '正在加载…' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '正在加载…' })).toHaveAttribute('aria-busy', 'true');
  });

  it('does not offer pagination when all matched entries are already displayed', () => {
    renderListing({ matchedCount: 1 });

    expect(screen.queryByRole('button', { name: '加载更多' })).not.toBeInTheDocument();
  });
});
