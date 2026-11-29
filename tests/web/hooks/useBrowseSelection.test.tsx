import { act, renderHook } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { entryKey } from '@/browse-directory';
import { useBrowseSelection } from '@/pages/browse/useBrowseSelection';
import type { Entry } from '@/types';

const entries: Entry[] = ['a', 'b', 'c', 'd', 'e'].map((name) => ({ type: 'folder', name }));
const [a, b, c, d, e] = entries.map(entryKey);

describe('directory selection', () => {
  it('extends and contracts a range in display order and can keep earlier selections', () => {
    const displayed = [entries[1], entries[3], entries[2]];
    const { result } = renderHook(() => useBrowseSelection({ scope: 'directory', entries, displayed }));

    act(() => result.current.selectOnly(b));
    act(() => result.current.selectRange(c, false));
    expect(result.current.selected).toEqual(new Set([b, d, c]));

    act(() => result.current.selectRange(d, false));
    expect(result.current.selected).toEqual(new Set([b, d]));

    act(() => result.current.toggleSelect(a));
    act(() => result.current.selectRange(c, true));
    expect(result.current.selected).toEqual(new Set([b, d, a, c]));
  });

  it('toggles the displayed page without losing selections outside it', () => {
    const { result } = renderHook(() => useBrowseSelection({ scope: 'directory', entries, displayed: entries.slice(0, 3) }));

    act(() => result.current.toggleSelect(e, true));
    act(() => result.current.toggleSelectAll());
    expect(result.current.allDisplayedSelected).toBe(true);
    expect(result.current.selected).toEqual(new Set([e, a, b, c]));

    act(() => result.current.toggleSelectAll());
    expect(result.current.selected).toEqual(new Set([e]));
    expect(result.current.touch).toBe(true);

    act(() => result.current.toggleSelect(e, true));
    expect(result.current.touch).toBe(false);
  });

  it('clears selection and the range anchor on navigation, even with identical names', () => {
    const { result, rerender } = renderHook(({ scope }) => useBrowseSelection({ scope, entries, displayed: entries }), {
      initialProps: { scope: 'first' },
    });

    act(() => result.current.toggleSelect(e, true));
    const previousReplace = result.current.replaceSelection;
    const previousToggle = result.current.toggleSelect;
    const previousRange = result.current.selectRange;
    const previousToggleAll = result.current.toggleSelectAll;
    rerender({ scope: 'second' });
    act(() => {
      previousReplace([e]);
      previousToggle(e, true);
      previousRange(b, false);
      previousToggleAll();
    });
    expect(result.current.selectedEntries).toEqual([]);
    expect(result.current.touch).toBe(false);

    act(() => result.current.selectRange(b, false));
    expect(result.current.selected).toEqual(new Set([b]));
    rerender({ scope: 'first' });
    expect(result.current.selectedEntries).toEqual([]);
  });

  it('merges a Shift range instead of collapsing a select-all selection', () => {
    const { result } = renderHook(() => useBrowseSelection({ scope: 'directory', entries, displayed: entries }));

    act(() => result.current.toggleSelectAll());
    expect(result.current.selected).toEqual(new Set([a, b, c, d, e]));

    act(() => result.current.selectRange(c, false));
    expect(result.current.selected).toEqual(new Set([a, b, c, d, e]));

    act(() => result.current.selectRange(e, false));
    expect(result.current.selected).toEqual(new Set([a, b, c, d, e]));
  });

  it('anchors a post-select-all range at the first displayed entry, even after more entries load', () => {
    const { result, rerender } = renderHook(({ visible }) => useBrowseSelection({ scope: 'directory', entries, displayed: visible }), {
      initialProps: { visible: entries.slice(0, 2) },
    });

    act(() => result.current.toggleSelectAll());
    expect(result.current.selected).toEqual(new Set([a, b]));

    rerender({ visible: entries });
    act(() => result.current.selectRange(d, false));
    expect(result.current.selected).toEqual(new Set([a, b, c, d]));
  });

  it('drops the range anchor when select all is toggled off', () => {
    const { result } = renderHook(() => useBrowseSelection({ scope: 'directory', entries, displayed: entries.slice(0, 3) }));

    act(() => result.current.toggleSelectAll());
    act(() => result.current.toggleSelectAll());
    expect(result.current.selected.size).toBe(0);

    act(() => result.current.selectRange(c, false));
    expect(result.current.selected).toEqual(new Set([c]));
  });

  it('leaves touch multi-select mode on a mouse single selection', () => {
    const { result } = renderHook(() => useBrowseSelection({ scope: 'directory', entries, displayed: entries }));

    act(() => result.current.toggleSelect(a, true));
    expect(result.current.touch).toBe(true);

    act(() => result.current.selectOnly(b));
    expect(result.current.selected).toEqual(new Set([b]));
    expect(result.current.touch).toBe(false);
  });
});
