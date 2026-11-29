import { useMemo, useState } from 'react';
import { entryKey } from '../../browse-directory';
import type { Entry } from '../../types';

/** Entry selection keyed by `type:name`, scoped to the active listing. */
export function useBrowseSelection({ entries, displayed }: { entries: Entry[]; displayed: Entry[] }) {
  const [selected, setSelected] = useState<Set<string>>(() => new Set());

  const selectedEntries = useMemo(() => entries.filter((entry) => selected.has(entryKey(entry))), [entries, selected]);
  const allDisplayedSelected = displayed.length > 0 && displayed.every((entry) => selected.has(entryKey(entry)));

  const selectOnly = (key: string) => {
    setSelected((current) => (current.size === 1 && current.has(key) ? current : new Set([key])));
  };

  const toggleSelect = (key: string) => {
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const toggleSelectAll = () => {
    if (allDisplayedSelected) {
      setSelected(new Set());
    } else {
      setSelected(new Set(displayed.map(entryKey)));
    }
  };

  return { selected, setSelected, selectedEntries, allDisplayedSelected, selectOnly, toggleSelect, toggleSelectAll };
}
