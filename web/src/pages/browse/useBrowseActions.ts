import { type Dispatch, type SetStateAction, useEffect } from 'react';
import type { NavigateFunction } from 'react-router-dom';
import type { FilterKey, SortKey, SortOrder } from '../../../../shared/browse';
import { ApiError, deleteJson, postJson, shortcutsApi } from '../../api';
import { entryKey } from '../../browse-directory';
import { errorMessage } from '../../errors';
import type { Entry, FileEntry, Space } from '../../types';
import { browseUrl, driveApi, fileUrl, joinPath, withAccount } from '../../util';
import { MAX_BULK_ACTIONS } from './limits';
import type { BrowseSnack, useBrowseDialogs } from './useBrowseDialogs';

/** Directory actions: navigation, download/copy, share/publish, delete/mkdir, sorting, and visit reporting. */
export function useBrowseActions({
  space,
  accountId,
  path,
  navigate,
  setQuery,
  setFilter,
  sort,
  setSort,
  setOrder,
  replaceSelection,
  copy,
  setSnack,
  reload,
  loadMore,
  loading,
  error,
  remoteSearch,
  canUseShortcuts,
  foreign,
  dialogs,
}: {
  space: Space;
  accountId?: string;
  path: string;
  navigate: NavigateFunction;
  setQuery: (value: string) => void;
  setFilter: (value: FilterKey) => void;
  sort: SortKey;
  setSort: Dispatch<SetStateAction<SortKey>>;
  setOrder: Dispatch<SetStateAction<SortOrder>>;
  replaceSelection: (keys: string[]) => void;
  copy: (text: string) => Promise<boolean>;
  setSnack: Dispatch<SetStateAction<BrowseSnack>>;
  reload: () => void;
  loadMore: () => Promise<void>;
  loading: boolean;
  error?: string;
  remoteSearch: string;
  canUseShortcuts: boolean;
  foreign: boolean;
  dialogs: ReturnType<typeof useBrowseDialogs>;
}) {
  const advanceDirectory = async () => {
    try {
      await loadMore();
    } catch (err) {
      if (err instanceof ApiError && err.code === 'BAD_CURSOR') {
        setSnack({ message: '目录已更新，已重新加载。', severity: 'success' });
        reload();
      } else {
        setSnack({ message: errorMessage(err, '加载失败'), severity: 'error' });
      }
    }
  };

  const openEntry = (entry: Entry) => {
    if (entry.type === 'folder') {
      navigate(browseUrl(joinPath(path, entry.name), space, accountId));
      return;
    }
    dialogs.openPreview(entry);
  };

  const downloadEntry = (entry: Entry) => {
    if (entry.type === 'folder') return;
    const link = document.createElement('a');
    link.href = fileUrl(joinPath(path, entry.name), false, space, accountId);
    link.download = entry.name;
    link.style.display = 'none';
    document.body.appendChild(link);
    link.click();
    link.remove();
  };

  const copyLink = async (entry: Entry) => {
    if (entry.type === 'folder') return;
    const ok = await copy(`${window.location.origin}${fileUrl(joinPath(path, entry.name), false, space, accountId)}`);
    setSnack(ok ? { message: '链接已复制', severity: 'success' } : { message: '复制失败', severity: 'error' });
  };

  const shareEntry = (entry: Entry) => {
    dialogs.closePreview();
    dialogs.closeInfo();
    dialogs.openShare({ entry, path: joinPath(path, entry.name) });
  };

  const publishFile = (file: FileEntry) => {
    dialogs.closePreview();
    dialogs.closeInfo();
    dialogs.openPublish({ file, path: joinPath(path, file.name) });
  };

  const clearFilters = () => {
    setQuery('');
    setFilter('all');
    replaceSelection([]);
    document.getElementById('global-search')?.focus();
  };

  const chooseSort = (next: SortKey) => {
    if (next === sort) setOrder((current) => (current === 'asc' ? 'desc' : 'asc'));
    else {
      setSort(next);
      setOrder('asc');
    }
  };

  const confirmDelete = async () => {
    const target = dialogs.pendingDelete;
    const items = target?.entries ?? [];
    if (!target || items.length === 0) return;
    // One `DELETE` per entry runs concurrently, so cap a batch at the move limit. The caller
    // rejects oversized selections before opening the dialog; this guard keeps the action safe
    // when a dialog was opened from a stale or programmatic path.
    if (items.length > MAX_BULK_ACTIONS) {
      setSnack({ message: `一次最多删除 ${MAX_BULK_ACTIONS} 项，请分批删除。`, severity: 'error' });
      return;
    }
    dialogs.setDeleting(true);
    try {
      const results = await Promise.allSettled(
        items.map((entry) => {
          const query = new URLSearchParams({
            path: joinPath(target.path, entry.name),
            ...(entry.type === 'folder' && { type: 'folder' }),
          });
          return deleteJson(withAccount(`${driveApi(space, 'entries')}?${query}`, accountId));
        }),
      );
      const failedEntries = items.filter((_, index) => results[index].status === 'rejected');
      const failed = failedEntries.length;
      if (failed === 0) setSnack({ message: items.length > 1 ? `已删除 ${items.length} 项` : '已删除', severity: 'success' });
      else if (failed === items.length) setSnack({ message: '删除失败，已保留所选项目，请重试。', severity: 'error' });
      else setSnack({ message: `有 ${failed} 项删除失败，已保留未删除项目。`, severity: 'error' });
      dialogs.closeDelete();
      replaceSelection(failedEntries.map(entryKey));
      if (failed !== items.length) reload();
    } catch (err) {
      setSnack({ message: errorMessage(err, '删除失败'), severity: 'error' });
    } finally {
      dialogs.setDeleting(false);
    }
  };

  const createFolder = async () => {
    const name = dialogs.folderNameInput.trim();
    if (!name) return;
    dialogs.setCreating(true);
    dialogs.setMkdirError(null);
    try {
      await postJson(withAccount(driveApi(space, 'directories'), accountId), { path, name });
      dialogs.closeMkdir();
      dialogs.setFolderNameInput('');
      setSnack({ message: '文件夹已创建', severity: 'success' });
      reload();
    } catch (err) {
      const message = errorMessage(err, '创建失败');
      dialogs.setMkdirError(message);
      setSnack({ message, severity: 'error' });
    } finally {
      dialogs.setCreating(false);
    }
  };

  const visibleFolder = !loading && !error;
  useEffect(() => {
    if (canUseShortcuts && !foreign && visibleFolder && !remoteSearch) {
      void shortcutsApi.visit({ space, path }).catch(() => undefined);
    }
  }, [canUseShortcuts, foreign, visibleFolder, remoteSearch, space, path]);

  return {
    reload,
    advanceDirectory,
    openEntry,
    downloadEntry,
    copyLink,
    shareEntry,
    publishFile,
    clearFilters,
    chooseSort,
    confirmDelete,
    createFolder,
  };
}
