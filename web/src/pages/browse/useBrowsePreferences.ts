import { useEffect, useState } from 'react';
import type { FolderPlacement, SortKey, SortOrder } from '../../../../shared/browse';
import type { ViewMode } from '../../components/FileCard';
import type { FolderOpenMode } from '../../types';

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

function initialFolderOpenMode(): FolderOpenMode {
  return localStorage.getItem('md-folder-open') === 'single-click' ? 'single-click' : 'double-click';
}

/** Persisted view, sort, and folder activation preferences. */
export function useBrowsePreferences() {
  const [sort, setSort] = useState<SortKey>(initialSort);
  const [order, setOrder] = useState<SortOrder>(initialOrder);
  const [folders, setFolders] = useState<FolderPlacement>(() =>
    localStorage.getItem('md-folder-placement') === 'mixed' ? 'mixed' : 'first',
  );
  const [view, setView] = useState<ViewMode>(initialView);
  const [folderOpenMode, setFolderOpenMode] = useState<FolderOpenMode>(initialFolderOpenMode);

  useEffect(() => {
    localStorage.setItem('md-view', view);
  }, [view]);

  useEffect(() => {
    localStorage.setItem('md-sort', sort);
    localStorage.setItem('md-order', order);
    localStorage.setItem('md-folder-placement', folders);
  }, [sort, order, folders]);

  useEffect(() => {
    localStorage.setItem('md-folder-open', folderOpenMode);
  }, [folderOpenMode]);

  return { sort, setSort, order, setOrder, folders, setFolders, view, setView, folderOpenMode, setFolderOpenMode };
}
