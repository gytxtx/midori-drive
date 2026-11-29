import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ComponentProps } from 'react';
import { describe, expect, it, vi } from 'vitest';
import FileCard from '@/components/FileCard';
import type { Entry } from '@/types';

function renderCard(
  entry: Entry,
  view: 'grid' | 'list',
  options?: Partial<Pick<ComponentProps<typeof FileCard>, 'selected' | 'touchSelectionMode' | 'folderOpenMode'>>,
) {
  const onOpen = vi.fn();
  const onSelect = vi.fn();
  const onToggleSelect = vi.fn();
  const onSelectRange = vi.fn();
  const onOpenMenu = vi.fn();
  const onContextMenu = vi.fn();
  const card = (
    <FileCard
      entry={entry}
      path="docs"
      space="public"
      view={view}
      folderOpenMode="double-click"
      selected={false}
      onOpen={onOpen}
      onSelect={onSelect}
      onToggleSelect={onToggleSelect}
      onSelectRange={onSelectRange}
      onOpenMenu={onOpenMenu}
      onContextMenu={onContextMenu}
      {...options}
    />
  );
  render(
    view === 'list' ? (
      <table>
        <tbody>{card}</tbody>
      </table>
    ) : (
      card
    ),
  );
  return { onOpen, onSelect, onToggleSelect, onSelectRange, onOpenMenu, onContextMenu };
}

const file: Entry = { type: 'file', name: 'report.txt', size: 12, modified: '2026-01-01T00:00:00Z', contentType: 'text/plain' };
const folder: Entry = { type: 'folder', name: 'archive' };
const touch = { pointerId: 1, pointerType: 'touch', isPrimary: true, button: 0, clientX: 20, clientY: 20 };

describe.each(['grid', 'list'] as const)('FileCard in %s view', (view) => {
  it('opens the desktop entry and its menu independently', async () => {
    const user = userEvent.setup();
    const { onOpen, onToggleSelect, onOpenMenu } = renderCard(file, view);

    const open = screen.getByRole('button', { name: '打开文件 report.txt' });
    expect(open).not.toHaveAttribute('aria-pressed');
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
    await user.click(open);
    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(onToggleSelect).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: 'report.txt 更多操作' }));
    expect(screen.getByRole('button', { name: 'report.txt 更多操作' })).toHaveStyle({ width: '44px', height: '44px' });
    expect(onOpenMenu).toHaveBeenCalledTimes(1);
    expect(onOpen).toHaveBeenCalledTimes(1);
  });

  it('opens a desktop entry with Enter and Space', async () => {
    const user = userEvent.setup();
    const { onOpen, onToggleSelect } = renderCard(file, view);

    screen.getByRole('button', { name: '打开文件 report.txt' }).focus();
    await user.keyboard('{Enter}');
    expect(onOpen).toHaveBeenCalledTimes(1);

    await user.keyboard(' ');
    expect(onOpen).toHaveBeenCalledTimes(2);
    expect(onToggleSelect).not.toHaveBeenCalled();
  });

  it('previews a file once on a desktop double-click', async () => {
    const user = userEvent.setup();
    const { onOpen } = renderCard(file, view);

    await user.dblClick(screen.getByRole('button', { name: '打开文件 report.txt' }));
    expect(onOpen).toHaveBeenCalledTimes(1);
  });

  it.each([file, folder])('supports additive and range selection for $name without opening it', async (entry) => {
    const user = userEvent.setup();
    const { onOpen, onSelect, onToggleSelect, onSelectRange } = renderCard(entry, view);
    const target = screen.getByRole('button', {
      name: `${entry.type === 'folder' ? '打开文件夹' : '打开文件'} ${entry.name}`,
    });

    fireEvent.click(target, { detail: 1, ctrlKey: true });
    fireEvent.click(target, { detail: 1, metaKey: true });
    fireEvent.click(target, { detail: 1, shiftKey: true });
    fireEvent.click(target, { detail: 1, shiftKey: true, ctrlKey: true });
    target.focus();
    await user.keyboard('{Control>} {/Control}{Shift>} {/Shift}');

    expect(onToggleSelect).toHaveBeenCalledTimes(3);
    expect(onSelectRange.mock.calls).toEqual([[false], [true], [false]]);
    expect(onSelect).not.toHaveBeenCalled();
    expect(onOpen).not.toHaveBeenCalled();
  });

  it('opens the context menu with Shift+F10', async () => {
    const user = userEvent.setup();
    const { onContextMenu } = renderCard(file, view);

    screen.getByRole('button', { name: '打开文件 report.txt' }).focus();
    await user.keyboard('{Shift>}{F10}{/Shift}');
    expect(onContextMenu).toHaveBeenCalledTimes(1);
  });

  it('selects a folder on one click and opens it on a double-click or keyboard activation', async () => {
    const user = userEvent.setup();
    const { onOpen, onSelect, onToggleSelect } = renderCard(folder, view);
    const open = screen.getByRole('button', { name: '打开文件夹 archive' });

    await user.click(open);
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(onToggleSelect).not.toHaveBeenCalled();
    expect(onOpen).not.toHaveBeenCalled();

    await user.dblClick(open);
    expect(onOpen).toHaveBeenCalledTimes(1);
    await user.keyboard('{Enter}');
    expect(onOpen).toHaveBeenCalledTimes(2);
  });

  it.each(['double-click', 'single-click'] as const)('toggles folder selection with Ctrl and Command in %s mode', (folderOpenMode) => {
    const { onOpen, onSelect, onToggleSelect } = renderCard(folder, view, { folderOpenMode });
    const open = screen.getByRole('button', { name: '打开文件夹 archive' });

    fireEvent.click(open, { detail: 1, ctrlKey: true });
    fireEvent.click(open, { detail: 1, metaKey: true });

    expect(onToggleSelect).toHaveBeenCalledTimes(2);
    expect(onSelect).not.toHaveBeenCalled();
    expect(onOpen).not.toHaveBeenCalled();
  });

  it('opens a folder with one mouse click when configured', async () => {
    const user = userEvent.setup();
    const { onOpen, onSelect } = renderCard(folder, view, { folderOpenMode: 'single-click' });

    await user.click(screen.getByRole('button', { name: '打开文件夹 archive' }));
    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(onSelect).not.toHaveBeenCalled();
  });

  it('opens a folder with a touch tap even when the primary pointer is a mouse', () => {
    const { onOpen, onSelect } = renderCard(folder, view);
    const open = screen.getByRole('button', { name: '打开文件夹 archive' });

    fireEvent.pointerDown(open, touch);
    fireEvent.pointerUp(open, touch);
    fireEvent.click(open, { detail: 1 });

    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(onSelect).not.toHaveBeenCalled();
  });

  it('opens instead of extending a mouse-built selection when tapped with a finger', () => {
    // Hybrid device: a selection exists, but it was built with the mouse, so no touch affordance
    // is shown. A finger tap must follow the visual state and open the file.
    const { onOpen, onToggleSelect } = renderCard(file, view, { selected: true });
    const tile = screen.getByRole('button', { name: '打开文件 report.txt' });

    fireEvent.pointerDown(tile, touch);
    fireEvent.pointerUp(tile, touch);
    fireEvent.click(tile, { detail: 1 });

    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(onToggleSelect).not.toHaveBeenCalled();
  });

  it('adds a touch tap to an existing touch selection on a device with a mouse', () => {
    const { onOpen, onToggleSelect } = renderCard(file, view, { touchSelectionMode: true });
    const tile = screen.getByRole('button', { name: 'report.txt' });

    fireEvent.pointerDown(tile, touch);
    fireEvent.pointerUp(tile, touch);
    fireEvent.click(tile, { detail: 1 });

    expect(onToggleSelect).toHaveBeenCalledWith(true);
    expect(onOpen).not.toHaveBeenCalled();
  });

  it.each([file, folder])('exposes a selected desktop entry without rendering a checkbox for $name', (entry) => {
    renderCard(entry, view, { selected: true });

    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
    const openLabel = `${entry.type === 'folder' ? '打开文件夹' : '打开文件'} ${entry.name}`;
    expect(screen.getByRole('button', { name: openLabel })).toHaveAccessibleDescription('已选中');
  });

  it('hides the file checkbox before touch selection mode and long-presses without opening the file', () => {
    vi.useFakeTimers();
    try {
      const { onOpen, onToggleSelect, onContextMenu } = renderCard(file, view);
      const tile = screen.getByRole('button', { name: '打开文件 report.txt' });
      expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();

      fireEvent.pointerDown(tile, touch);
      vi.advanceTimersByTime(500);
      fireEvent.contextMenu(tile);
      fireEvent.pointerUp(tile, touch);
      fireEvent.click(tile, { detail: 1 });

      expect(onToggleSelect).toHaveBeenCalledTimes(1);
      expect(onContextMenu).not.toHaveBeenCalled();
      expect(onOpen).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it.each([
    { entry: file, selected: true },
    { entry: folder, selected: false },
  ])('shows a checkbox and toggles $entry.name in touch selection mode', async ({ entry, selected }) => {
    const user = userEvent.setup();
    const { onOpen, onToggleSelect } = renderCard(entry, view, { touchSelectionMode: true, selected });

    const tile = screen.getByRole('button', { name: entry.name, pressed: selected });
    const checkbox = screen.getByRole('checkbox', { name: `${selected ? '取消选择' : '选择'} ${entry.name}` });
    expect(checkbox).toHaveProperty('checked', selected);
    await user.click(checkbox);
    fireEvent.pointerDown(tile, touch);
    fireEvent.pointerUp(tile, touch);
    fireEvent.click(tile, { detail: 1 });
    expect(onToggleSelect).toHaveBeenCalledTimes(2);
    expect(onOpen).not.toHaveBeenCalled();
  });

  it('cancels a pending touch selection when the finger moves', () => {
    vi.useFakeTimers();
    try {
      const { onOpen, onToggleSelect } = renderCard(folder, view);
      const tile = screen.getByRole('button', { name: '打开文件夹 archive' });
      expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();

      fireEvent.pointerDown(tile, touch);
      fireEvent.pointerMove(tile, { ...touch, clientY: 40 });
      vi.advanceTimersByTime(500);
      fireEvent.pointerUp(tile, touch);
      fireEvent.click(tile, { detail: 1 });

      expect(onToggleSelect).not.toHaveBeenCalled();
      expect(onOpen).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });
});
