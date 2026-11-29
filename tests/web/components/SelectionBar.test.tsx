import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import SelectionBar from '@/components/browse/SelectionBar';
import type { Entry } from '@/types';

const file: Entry = { type: 'file', name: 'notes.txt', size: 12, modified: '2026-01-01T00:00:00Z', contentType: 'text/plain' };

function renderBar(overrides: { sticky?: boolean; entries?: Entry[]; allSelected?: boolean } = {}) {
  const { entries = [file], ...options } = overrides;
  const props = {
    selectedEntries: entries,
    allSelected: false,
    canMove: true,
    canDelete: true,
    sticky: false,
    onClear: vi.fn(),
    onToggleSelectAll: vi.fn(),
    onOpen: vi.fn(),
    onDownload: vi.fn(),
    onInfo: vi.fn(),
    onMove: vi.fn(),
    onDelete: vi.fn(),
    ...options,
  };
  render(<SelectionBar {...props} />);
  return props;
}

describe('SelectionBar mobile layout', () => {
  it('fixes touch selections above the mobile navigation and keeps all actions reachable', () => {
    renderBar({ sticky: true });

    const toolbar = screen.getByRole('toolbar', { name: '已选项目操作' });
    expect(toolbar).toHaveStyle({ position: 'fixed' });
    expect(document.head.textContent).toContain('bottom:calc(88px + env(safe-area-inset-bottom, 0px))');
    expect(document.head.textContent).toContain('bottom:24px');
    expect(toolbar.children).toHaveLength(2);
    expect(screen.getByRole('status')).toHaveTextContent('1 项已选');
    for (const name of ['取消选择', '全选本页', '预览', '下载', '查看详情', '移动所选', '删除所选']) {
      expect(screen.getByRole('button', { name })).toBeEnabled();
    }
  });

  it('keeps mouse selections inline without selection-mode controls changing behavior', async () => {
    const user = userEvent.setup();
    const props = renderBar();

    expect(screen.getByRole('toolbar')).toHaveStyle({ position: 'static', flexDirection: 'row' });
    await user.click(screen.getByRole('button', { name: '取消选择' }));
    await user.click(screen.getByRole('button', { name: '全选本页' }));
    expect(props.onClear).toHaveBeenCalledOnce();
    expect(props.onToggleSelectAll).toHaveBeenCalledOnce();
  });

  it('keeps bulk actions available for a large selection without single-item actions', () => {
    renderBar({ entries: Array.from({ length: 1000 }, (_, index) => ({ type: 'folder', name: `folder-${index}` })), sticky: true });

    expect(screen.getByRole('status')).toHaveTextContent('1000 项已选');
    expect(screen.getByRole('button', { name: '全选本页' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '打开' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '下载' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '移动所选' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '删除所选' })).toBeInTheDocument();
  });

  it('shows only applicable actions for multiple selected folders', () => {
    const folder: Entry = { type: 'folder', name: 'docs' };
    renderBar({ entries: [folder, { type: 'folder', name: 'photos' }], sticky: true, allSelected: true });

    expect(screen.getByRole('status')).toHaveTextContent('2 项已选');
    expect(screen.getByRole('button', { name: '取消全选' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '打开' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '下载' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '移动所选' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '删除所选' })).toBeInTheDocument();
  });
});
