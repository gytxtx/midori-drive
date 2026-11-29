import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import FileCard from '@/components/FileCard';
import type { Entry } from '@/types';

function renderCard(entry: Entry, view: 'grid' | 'list' = 'grid') {
  const onOpen = vi.fn();
  const onToggleSelect = vi.fn();
  const onOpenMenu = vi.fn();
  const onContextMenu = vi.fn();
  render(
    <FileCard
      entry={entry}
      path="docs"
      space="public"
      view={view}
      selected={false}
      selectionMode={false}
      onOpen={onOpen}
      onToggleSelect={onToggleSelect}
      onOpenMenu={onOpenMenu}
      onContextMenu={onContextMenu}
    />,
  );
  return { onOpen, onToggleSelect, onOpenMenu, onContextMenu };
}

const file: Entry = { type: 'file', name: 'report.txt', size: 12, modified: '2026-01-01T00:00:00Z', contentType: 'text/plain' };

describe('FileCard', () => {
  it.each(['grid', 'list'] as const)('keeps open, select, and menu as independent controls in %s view', async (view) => {
    const user = userEvent.setup();
    const { onOpen, onToggleSelect, onOpenMenu } = renderCard(file, view);

    const open = screen.getByRole('button', { name: '打开文件 report.txt' });
    expect(open).not.toHaveAttribute('aria-pressed');
    await user.click(open);
    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(onToggleSelect).not.toHaveBeenCalled();

    await user.click(screen.getByRole('checkbox', { name: '选择 report.txt' }));
    expect(onToggleSelect).toHaveBeenCalledTimes(1);
    expect(onOpen).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole('button', { name: 'report.txt 更多操作' }));
    expect(onOpenMenu).toHaveBeenCalledTimes(1);
    expect(onOpen).toHaveBeenCalledTimes(1);
  });

  it('opens with Enter and selects with Space using native button behavior', async () => {
    const user = userEvent.setup();
    const { onOpen, onToggleSelect } = renderCard(file);

    screen.getByRole('button', { name: '打开文件 report.txt' }).focus();
    await user.keyboard('{Enter}');
    expect(onOpen).toHaveBeenCalledTimes(1);

    await user.keyboard(' ');
    expect(onOpen).toHaveBeenCalledTimes(2);
    expect(onToggleSelect).not.toHaveBeenCalled();
  });

  it('opens the context menu with Shift+F10', async () => {
    const user = userEvent.setup();
    const { onContextMenu } = renderCard(file);

    screen.getByRole('button', { name: '打开文件 report.txt' }).focus();
    await user.keyboard('{Shift>}{F10}{/Shift}');
    expect(onContextMenu).toHaveBeenCalledTimes(1);
  });
});
