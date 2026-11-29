import { useMemo, useState } from 'react';
import { entryKey } from '../../browse-directory';
import type { Entry } from '../../types';

/**
 * `touch` marks a selection that was *built by touch*, not just any non-empty selection. It is the
 * single criterion for touch affordances (checkboxes, sticky bar, tap-to-toggle), so a hybrid
 * device never shows touch visuals for a mouse-built selection or vice versa.
 *
 * `mergeRanges` records that the last bulk action was 全选, so a following Shift click merges the
 * new range into the existing keys instead of collapsing a page-sized selection back to one slice.
 */
type Selection = { scope: string; keys: Set<string>; anchor: string | null; touch: boolean; mergeRanges: boolean };

function emptySelection(scope: string): Selection {
  return { scope, keys: new Set(), anchor: null, touch: false, mergeRanges: false };
}

/** Entry selection keyed by `type:name`, scoped to the active listing. */
export function useBrowseSelection({ scope, entries, displayed }: { scope: string; entries: Entry[]; displayed: Entry[] }) {
  const [selection, setSelection] = useState(() => emptySelection(scope));
  if (selection.scope !== scope) setSelection(emptySelection(scope));

  const selectedEntries = useMemo(() => entries.filter((entry) => selection.keys.has(entryKey(entry))), [entries, selection.keys]);
  const allDisplayedSelected = displayed.length > 0 && displayed.every((entry) => selection.keys.has(entryKey(entry)));

  const replaceSelection = (keys: string[]) => {
    setSelection((current) =>
      current.scope === scope
        ? { ...current, keys: new Set(keys), anchor: keys[0] ?? null, mergeRanges: false, touch: keys.length > 0 && current.touch }
        : current,
    );
  };

  const clearSelection = () => replaceSelection([]);

  /** Mouse single click: replaces the selection and leaves touch multi-select mode. */
  const selectOnly = (key: string) => {
    setSelection((current) =>
      current.scope === scope ? { ...current, keys: new Set([key]), anchor: key, mergeRanges: false, touch: false } : current,
    );
  };

  const toggleSelect = (key: string, touch = false) => {
    setSelection((current) => {
      if (current.scope !== scope) return current;
      const keys = new Set(current.keys);
      if (keys.has(key)) keys.delete(key);
      else keys.add(key);
      return { ...current, keys, anchor: key, mergeRanges: false, touch: keys.size > 0 && (current.touch || touch) };
    });
  };

  const selectRange = (key: string, additive: boolean) => {
    const displayedKeys = displayed.map(entryKey);
    const end = displayedKeys.indexOf(key);
    if (end === -1) return;
    setSelection((current) => {
      if (current.scope !== scope) return current;
      const anchor = current.anchor === null ? -1 : displayedKeys.indexOf(current.anchor);
      const start = anchor === -1 ? end : anchor;
      // A range started after 全选 merges (like Ctrl/⌘) so a Shift click cannot shrink the page.
      const merge = additive || current.mergeRanges;
      const keys = new Set(merge ? current.keys : undefined);
      for (const item of displayedKeys.slice(Math.min(start, end), Math.max(start, end) + 1)) keys.add(item);
      return { ...current, keys, anchor: displayedKeys[start], mergeRanges: current.mergeRanges && merge };
    });
  };

  const toggleSelectAll = () => {
    const displayedKeys = displayed.map(entryKey);
    if (!displayedKeys.length) return;
    setSelection((current) => {
      if (current.scope !== scope) return current;
      const keys = new Set(current.keys);
      const remove = displayedKeys.every((key) => keys.has(key));
      for (const key of displayedKeys) {
        if (remove) keys.delete(key);
        else keys.add(key);
      }
      return {
        ...current,
        keys,
        // Selecting all anchors a range at the first displayed entry; clearing drops the anchor.
        anchor: remove ? null : displayedKeys[0],
        mergeRanges: !remove,
        touch: keys.size > 0 && current.touch,
      };
    });
  };

  return {
    selected: selection.keys,
    selectedEntries,
    touch: selectedEntries.length > 0 && selection.touch,
    allDisplayedSelected,
    clearSelection,
    replaceSelection,
    selectOnly,
    toggleSelect,
    selectRange,
    toggleSelectAll,
  };
}
