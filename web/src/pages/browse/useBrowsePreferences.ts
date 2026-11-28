import { useEffect, useState } from 'react';
import type { SortKey, SortOrder } from '../../../../shared/browse';
import type { ViewMode } from '../../components/FileCard';

function initialView(): ViewMode {
  return localStorage.getItem('md-view') === 'list' ? 'list' : 'grid';
}

function initialSort(): SortKey {
  const value = localStorage.getItem('md-sort');
  return value === 'modified' || value === 'size' ? value : 'name';
}

function initialOrder(): SortOrder {
  return localStorage.getItem('md-order') === 'desc' ? 'desc' : 'asc';
}

/** Persisted browse view mode and sort preferences. */
export function useBrowsePreferences() {
  const [sort, setSort] = useState<SortKey>(initialSort);
  const [order, setOrder] = useState<SortOrder>(initialOrder);
  const [view, setView] = useState<ViewMode>(initialView);

  useEffect(() => {
    localStorage.setItem('md-view', view);
  }, [view]);

  useEffect(() => {
    localStorage.setItem('md-sort', sort);
    localStorage.setItem('md-order', order);
  }, [sort, order]);

  return { sort, setSort, order, setOrder, view, setView };
}
