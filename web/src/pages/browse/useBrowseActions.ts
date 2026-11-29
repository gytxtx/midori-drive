import { type Dispatch, type SetStateAction, useEffect } from 'react';
import type { NavigateFunction } from 'react-router-dom';
import type { FilterKey, SortKey, SortOrder } from '../../../../shared/browse';
import { deleteJson, postJson } from '../../api';
import { entryKey } from '../../browse-directory';
import { errorMessage } from '../../errors';
import type { Entry, FileEntry, Space } from '../../types';
import { browseUrl, driveApi, fileUrl, joinPath, withAccount } from '../../util';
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
  setSelected,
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
  setSelected: Dispatch<SetStateAction<Set<string>>>;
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
      setSnack({ message: errorMessage(err, '加载失败'), severity: 'error' });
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

  const shareFile = (file: FileEntry) => {
    dialogs.closePreview();
    dialogs.closeInfo();
    dialogs.openShare({ file, path: joinPath(path, file.name) });
  };

  const publishFile = (file: FileEntry) => {
    dialogs.closePreview();
    dialogs.closeInfo();
    dialogs.openPublish({ file, path: joinPath(path, file.name) });
  };

  const clearFilters = () => {
    setQuery('');
    setFilter('all');
    setSelected(new Set());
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
    const items = dialogs.pendingDelete ?? [];
    if (items.length === 0) return;
    dialogs.setDeleting(true);
    try {
      const results = await Promise.allSettled(
        items.map((entry) =>
          deleteJson(withAccount(driveApi(space, 'file'), accountId), {
            path: joinPath(path, entry.name),
            folder: entry.type === 'folder',
          }),
        ),
      );
      const failedEntries = items.filter((_, index) => results[index].status === 'rejected');
      const failed = failedEntries.length;
      if (failed === 0) setSnack({ message: items.length > 1 ? `已删除 ${items.length} 项` : '已删除', severity: 'success' });
      else if (failed === items.length) setSnack({ message: '删除失败，已保留所选项目，请重试。', severity: 'error' });
      else setSnack({ message: `有 ${failed} 项删除失败，已保留未删除项目。`, severity: 'error' });
      dialogs.closeDelete();
      setSelected(new Set(failedEntries.map((entry) => entryKey(entry))));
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
    try {
      await postJson(withAccount(driveApi(space, 'mkdir'), accountId), { path, name });
      dialogs.closeMkdir();
      dialogs.setFolderNameInput('');
      setSnack({ message: '文件夹已创建', severity: 'success' });
      reload();
    } catch (err) {
      setSnack({ message: errorMessage(err, '创建失败'), severity: 'error' });
    } finally {
      dialogs.setCreating(false);
    }
  };

  const visibleFolder = !loading && !error;
  useEffect(() => {
    if (canUseShortcuts && !foreign && visibleFolder && !remoteSearch) {
      void postJson('/api/folder-shortcuts', { space, path, action: 'visit' }).catch(() => undefined);
    }
  }, [canUseShortcuts, foreign, visibleFolder, remoteSearch, space, path]);

  return {
    reload,
    advanceDirectory,
    openEntry,
    downloadEntry,
    copyLink,
    shareFile,
    publishFile,
    clearFilters,
    chooseSort,
    confirmDelete,
    createFolder,
  };
}
