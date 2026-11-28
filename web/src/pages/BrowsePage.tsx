import FolderOpenRoundedIcon from '@mui/icons-material/FolderOpenRounded';
import { Alert, Box, Button, Dialog, Skeleton, Snackbar, Typography, useMediaQuery, useTheme } from '@mui/material';
import { type DragEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { compareEntries, type FilterKey, matchesFilter, type SortKey, type SortOrder } from '../../../shared/browse';
import { AccountScopeContext } from '../account-scope';
import { api, deleteJson, postJson } from '../api';
import { entryKey, useBrowseDirectory } from '../browse-directory';
import Breadcrumbs from '../components/Breadcrumbs';
import { BrowseOptionsDialog, DeleteConfirmDialog, MkdirDialog } from '../components/browse/BrowseDialogs';
import BrowseToolbar from '../components/browse/BrowseToolbar';
import DragDropOverlay from '../components/browse/DragDropOverlay';
import EntryContextMenu, { type ContextMenuState } from '../components/browse/EntryContextMenu';
import SelectionBar from '../components/browse/SelectionBar';
import DetailsPanel from '../components/DetailsPanel';
import DirectorySearch from '../components/DirectorySearch';
import FavoriteFolderButton from '../components/FavoriteFolderButton';
import FileCard, { type ViewMode } from '../components/FileCard';
import MoveDialog from '../components/MoveDialog';
import PreviewDialog from '../components/PreviewDialog';
import PublishDialog from '../components/PublishDialog';
import ReadmePanel from '../components/ReadmePanel';
import ShareDialog from '../components/ShareDialog';
import EmptyState from '../components/ui/EmptyState';
import ErrorAlert from '../components/ui/ErrorAlert';
import { errorMessage } from '../errors';
import { droppedFiles } from '../folder-upload';
import { useCopyToClipboard } from '../hooks/useCopyToClipboard';
import { hasPermission, useSession } from '../session';
import type { Entry, FileEntry, Space, Stats } from '../types';
import { type UploadTarget, useUploadQueue } from '../upload-queue';
import { browseUrl, driveApi, fileUrl, formatBytes, joinPath, withAccount } from '../util';

const folderColumns = { xs: 'repeat(2, minmax(0, 1fr))', sm: 'repeat(auto-fill, minmax(210px, 1fr))' };
const fileColumns = { xs: 'repeat(2, minmax(0, 1fr))', sm: 'repeat(auto-fill, minmax(172px, 1fr))' };
const DISPLAY_PAGE_SIZE = 120;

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

/** Main directory browser page supporting public and private spaces, drag-drop upload, and right-click context actions. */
export default function BrowsePage({ space }: { space: Space }) {
  const params = useParams();
  const navigate = useNavigate();
  const theme = useTheme();
  const stackedInfo = useMediaQuery(theme.breakpoints.down('lg'));
  const { session } = useSession();
  const { enqueueFiles, openFilePicker, openFolderPicker, setActiveTarget } = useUploadQueue();
  const privateSpace = space === 'private';
  const [searchParams, setSearchParams] = useSearchParams();
  const accountId = privateSpace ? (searchParams.get('account') ?? undefined) : undefined;
  const foreign = Boolean(session.authenticated && session.role === 'administrator' && session.id && accountId && accountId !== session.id);
  const atRoot = !(params['*'] ?? '').split('/').filter(Boolean).length;
  const canShare = privateSpace && !foreign && hasPermission(session, 'shares:manage');
  const canPublish = privateSpace && !foreign && hasPermission(session, 'publish:manage');
  const canUseShortcuts = !foreign && hasPermission(session, 'shortcuts:manage');
  const spaceLabel = privateSpace ? '我的空间' : '公开区';
  const [ownerName, setOwnerName] = useState('');

  useEffect(() => {
    if (!foreign || !accountId) {
      setOwnerName('');
      return;
    }
    let cancelled = false;
    api<{ username: string; displayName: string | null }>(`/api/admin/accounts/${encodeURIComponent(accountId)}`)
      .then((account) => {
        if (!cancelled) setOwnerName(account.displayName || account.username);
      })
      .catch(() => {
        if (!cancelled) setOwnerName(accountId);
      });
    return () => {
      cancelled = true;
    };
  }, [accountId, foreign]);

  const path = useMemo(() => (params['*'] ?? '').split('/').filter(Boolean).join('/'), [params]);
  const folderName = path ? (path.split('/').pop() ?? spaceLabel) : spaceLabel;

  const query = searchParams.get('q') ?? '';
  const remoteSearch = query.trim();
  const searching = Boolean(remoteSearch);
  const setQuery = useCallback(
    (value: string) => {
      const next = new URLSearchParams(searchParams);
      if (value) next.set('q', value);
      else next.delete('q');
      setSearchParams(next, { replace: true });
    },
    [searchParams, setSearchParams],
  );

  const [stats, setStats] = useState<Stats | null>(null);
  const [readme, setReadme] = useState<string | null>(null);
  const [reloadToken, setReloadToken] = useState(0);
  const readmeRequestedRef = useRef('');
  const readmeAbortRef = useRef<AbortController | null>(null);

  const directoryScope = JSON.stringify([space, accountId, path]);
  const [filterState, setFilterState] = useState<{ scope: string; value: FilterKey }>();
  const filter = filterState?.scope === directoryScope ? filterState.value : 'all';
  const setFilter = (value: FilterKey) => setFilterState({ scope: directoryScope, value });
  const [sort, setSort] = useState<SortKey>(initialSort);
  const [order, setOrder] = useState<SortOrder>(initialOrder);
  const [view, setView] = useState<ViewMode>(initialView);
  const [mobileOptionsOpen, setMobileOptionsOpen] = useState(false);
  const [displayLimit, setDisplayLimit] = useState(DISPLAY_PAGE_SIZE);

  const listParams = new URLSearchParams({ path, browse: '1', ...(privateSpace && { sort, order, filter }) });
  const listUrl = searching ? null : withAccount(`${driveApi(space, 'list')}?${listParams}`, accountId);
  const { entries, cursor, rootMount, error, loading, loadingMore, loadMore } = useBrowseDirectory(listUrl, reloadToken);
  const writable = !atRoot || rootMount?.writable === true;
  const canManage = writable && hasPermission(session, `${space}:manage`);
  const canUpload = writable && hasPermission(session, `${space}:upload`);
  const isMountEntry = (entry: Entry) => atRoot && entry.type === 'folder' && rootMount?.namedMounts.includes(entry.name) === true;

  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const [infoOpen, setInfoOpen] = useState(false);
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);

  const [preview, setPreview] = useState<FileEntry | null>(null);
  const [shareTarget, setShareTarget] = useState<{ file: FileEntry; path: string } | null>(null);
  const [publishTarget, setPublishTarget] = useState<{ file: FileEntry; path: string } | null>(null);
  const [moveFiles, setMoveFiles] = useState<FileEntry[] | null>(null);
  const [pendingDelete, setPendingDelete] = useState<Entry[] | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [mkdirOpen, setMkdirOpen] = useState(false);
  const [folderNameInput, setFolderNameInput] = useState('');
  const [creating, setCreating] = useState(false);
  const [draggingOver, setDraggingOver] = useState(false);
  const dragDepthRef = useRef(0);
  const [snack, setSnack] = useState<{ message: string; severity: 'success' | 'error'; queued?: boolean } | null>(null);
  const { copy } = useCopyToClipboard();

  useEffect(() => {
    localStorage.setItem('md-view', view);
  }, [view]);

  useEffect(() => {
    localStorage.setItem('md-sort', sort);
    localStorage.setItem('md-order', order);
  }, [sort, order]);

  useEffect(() => {
    setSelected(new Set());
    setFilterState(undefined);
    setContextMenu(null);
    setMobileOptionsOpen(false);
    setInfoOpen(false);
    setPreview(null);
    setShareTarget(null);
    setPublishTarget(null);
    setMoveFiles(null);
    setPendingDelete(null);
    setDeleting(false);
    setMkdirOpen(false);
    setFolderNameInput('');
    dragDepthRef.current = 0;
    setDraggingOver(false);
    window.scrollTo({ top: 0 });
  }, [directoryScope]);

  useEffect(() => {
    setSelected(new Set());
  }, [query, filter]);

  useEffect(() => {
    setDisplayLimit(DISPLAY_PAGE_SIZE);
  }, [directoryScope, filter, sort, order, reloadToken]);

  useEffect(() => {
    if (searching) {
      setActiveTarget(null);
      return;
    }
    setActiveTarget({
      space,
      path,
      accountId,
      canUpload,
      canManage,
      openMkdir: () => setMkdirOpen(true),
    });
    return () => setActiveTarget(null);
  }, [searching, space, path, accountId, canUpload, canManage, setActiveTarget]);

  const reload = useCallback(() => {
    freshStatsRef.current = true;
    setReloadToken((value) => value + 1);
    window.dispatchEvent(new Event('md-stats-changed'));
  }, []);

  useEffect(() => {
    const onUploadDone = (event: Event) => {
      const detail = (event as CustomEvent<{ targets?: UploadTarget[] }>).detail;
      const targets = detail?.targets ?? [];
      const matchesHere = targets.some(
        (target) =>
          target.space === space &&
          target.accountId === accountId &&
          (target.path === path || target.path.startsWith(path ? `${path}/` : '')),
      );
      if (matchesHere) reload();
    };
    window.addEventListener('md-upload-done', onUploadDone);
    return () => window.removeEventListener('md-upload-done', onUploadDone);
  }, [space, path, accountId, reload]);

  const freshStatsRef = useRef(false);
  useEffect(() => {
    if (searching) return;
    let cancelled = false;
    const fresh = freshStatsRef.current;
    freshStatsRef.current = false;
    setStats(null);
    api<Stats>(withAccount(`${driveApi(space, 'size')}?path=${encodeURIComponent(path)}&fresh=${fresh ? '1' : '0'}`, accountId))
      .then((value) => {
        if (!cancelled) setStats(value);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [path, reloadToken, space, accountId, searching]);

  const readmeScope = `${directoryScope}|${reloadToken}`;
  useEffect(() => {
    readmeRequestedRef.current = '';
    readmeAbortRef.current?.abort();
    readmeAbortRef.current = null;
    setReadme(null);
    return () => {
      readmeAbortRef.current?.abort();
      readmeAbortRef.current = null;
    };
  }, [readmeScope, searching]);

  useEffect(() => {
    if (searching || loading) return;
    const hasReadme = entries.some((entry) => entry.type === 'file' && entry.name.toLowerCase() === 'readme.md');
    // Only a fully loaded listing can prove the directory has no README.md.
    if (!hasReadme && cursor === null) return;
    if (readmeRequestedRef.current === readmeScope) return;
    readmeRequestedRef.current = readmeScope;
    const controller = new AbortController();
    readmeAbortRef.current = controller;
    api<{ content: string }>(withAccount(`${driveApi(space, 'readme')}?path=${encodeURIComponent(path)}`, accountId), {
      signal: controller.signal,
    })
      .then((value) => {
        if (!controller.signal.aborted) setReadme(value.content);
      })
      .catch(() => undefined);
  }, [accountId, cursor, entries, loading, path, readmeScope, searching, space]);

  const advanceDirectory = async () => {
    try {
      await loadMore();
    } catch (err) {
      setSnack({ message: errorMessage(err, '加载失败'), severity: 'error' });
    }
  };

  const matched = useMemo(() => {
    if (privateSpace) return entries;
    const options = { filter, sort, order };
    return entries.filter((entry) => matchesFilter(entry, filter)).sort((a, b) => compareEntries(a, b, options));
  }, [entries, filter, order, privateSpace, sort]);
  const displayed = privateSpace ? matched : matched.slice(0, displayLimit);
  const folders = displayed.filter((entry) => entry.type === 'folder');
  const files = displayed.filter((entry) => entry.type === 'file');
  const previewFiles = useMemo(() => matched.filter((entry) => entry.type === 'file'), [matched]);

  const folderCount = entries.filter((entry) => entry.type === 'folder').length;
  const fileCount = entries.length - folderCount;
  const selectedEntries = useMemo(() => entries.filter((entry) => selected.has(entryKey(entry))), [entries, selected]);
  const allDisplayedSelected = displayed.length > 0 && displayed.every((entry) => selected.has(entryKey(entry)));
  const filtered = filter !== 'all';
  const publicPartial = !privateSpace && cursor !== null;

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

  const openEntry = (entry: Entry) => {
    if (entry.type === 'folder') {
      navigate(browseUrl(joinPath(path, entry.name), space, accountId));
      return;
    }
    setPreview(entry);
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
    setPreview(null);
    setInfoOpen(false);
    setShareTarget({ file, path: joinPath(path, file.name) });
  };

  const publishFile = (file: FileEntry) => {
    setPreview(null);
    setInfoOpen(false);
    setPublishTarget({ file, path: joinPath(path, file.name) });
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
    const items = pendingDelete ?? [];
    if (items.length === 0) return;
    setDeleting(true);
    try {
      const results = await Promise.allSettled(
        items.map((entry) =>
          deleteJson(withAccount(driveApi(space, 'file'), accountId), {
            path: joinPath(path, entry.name),
            folder: entry.type === 'folder',
          }),
        ),
      );
      const failed = results.filter((result) => result.status === 'rejected').length;
      if (failed === 0) setSnack({ message: items.length > 1 ? `已删除 ${items.length} 项` : '已删除', severity: 'success' });
      else if (failed === items.length) setSnack({ message: '删除失败', severity: 'error' });
      else setSnack({ message: `有 ${failed} 项删除失败`, severity: 'error' });
      setPendingDelete(null);
      setSelected(new Set());
      if (failed !== items.length) reload();
    } catch (err) {
      setSnack({ message: errorMessage(err, '删除失败'), severity: 'error' });
    } finally {
      setDeleting(false);
    }
  };

  const createFolder = async () => {
    const name = folderNameInput.trim();
    if (!name) return;
    setCreating(true);
    try {
      await postJson(withAccount(driveApi(space, 'mkdir'), accountId), { path, name });
      setMkdirOpen(false);
      setFolderNameInput('');
      setSnack({ message: '文件夹已创建', severity: 'success' });
      reload();
    } catch (err) {
      setSnack({ message: errorMessage(err, '创建失败'), severity: 'error' });
    } finally {
      setCreating(false);
    }
  };

  const visibleFolder = !loading && !error;
  useEffect(() => {
    if (canUseShortcuts && !foreign && visibleFolder && !remoteSearch) {
      void postJson('/api/folder-shortcuts', { space, path, action: 'visit' }).catch(() => undefined);
    }
  }, [canUseShortcuts, foreign, visibleFolder, remoteSearch, space, path]);

  const handleDragEnter = (event: DragEvent) => {
    if (!canUpload || !event.dataTransfer.types.includes('Files')) return;
    event.preventDefault();
    dragDepthRef.current += 1;
    setDraggingOver(true);
  };

  const handleDragOver = (event: DragEvent) => {
    if (!canUpload || !event.dataTransfer.types.includes('Files')) return;
    event.preventDefault();
  };

  const handleDragLeave = (event: DragEvent) => {
    if (!canUpload || !event.dataTransfer.types.includes('Files')) return;
    event.preventDefault();
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (dragDepthRef.current === 0) setDraggingOver(false);
  };

  const handleDrop = (event: DragEvent) => {
    if (!canUpload || !event.dataTransfer.types.includes('Files')) return;
    event.preventDefault();
    dragDepthRef.current = 0;
    setDraggingOver(false);
    void droppedFiles(event.dataTransfer).then(
      (dropped) => enqueueFiles(dropped, { space, path, accountId }),
      () => setSnack({ message: '无法读取拖入的文件夹，请使用「+ 新建」重新选择。', severity: 'error' }),
    );
  };

  const previewIndex = preview ? previewFiles.findIndex((file) => file.name === preview.name) : -1;
  const adjacentPreview =
    previewIndex < 0
      ? undefined
      : {
          previous: previewIndex > 0 ? () => setPreview(previewFiles[previewIndex - 1]) : undefined,
          next: previewIndex + 1 < previewFiles.length ? () => setPreview(previewFiles[previewIndex + 1]) : undefined,
        };
  const canMoveSelection =
    privateSpace &&
    canManage &&
    selectedEntries.length > 0 &&
    selectedEntries.length <= 100 &&
    selectedEntries.every((entry) => entry.type === 'file' && entry.version);
  const canDeleteSelection = canManage && selectedEntries.length > 0 && selectedEntries.every((entry) => !isMountEntry(entry));

  const summary = error
    ? '目录加载失败'
    : loading
      ? '正在加载…'
      : filtered
        ? `显示 ${displayed.length} 项${displayed.length < matched.length ? `（已找到 ${matched.length} 项）` : ''}`
        : `本级 ${folderCount} 个文件夹、${fileCount} 个文件${cursor ? '（已加载）' : ''}${
            stats
              ? `；含子目录共 ${stats.folders} 个文件夹、${stats.files} 个文件，合计 ${formatBytes(stats.bytes)}${stats.complete ? '' : '（部分）'}`
              : ''
          }`;

  const details = (
    <DetailsPanel
      folderName={folderName}
      path={path}
      space={space}
      stats={stats}
      folderCount={folderCount}
      fileCount={fileCount}
      selected={selectedEntries}
      admin={canDeleteSelection}
      onClose={() => setInfoOpen(false)}
      onOpen={(entry) => {
        setInfoOpen(false);
        openEntry(entry);
      }}
      onDelete={(items) => {
        setInfoOpen(false);
        setPendingDelete(items);
      }}
      onCopyLink={(entry) => void copyLink(entry)}
      onShare={canShare ? shareFile : undefined}
      onPublish={canPublish ? publishFile : undefined}
    />
  );

  if (remoteSearch) {
    return (
      <AccountScopeContext.Provider value={accountId}>
        <DirectorySearch
          key={JSON.stringify([directoryScope, remoteSearch])}
          path={path}
          query={remoteSearch}
          space={space}
          accountId={accountId}
        />
      </AccountScopeContext.Provider>
    );
  }

  return (
    <AccountScopeContext.Provider value={accountId}>
      <Box sx={{ px: { xs: 0, md: 2 }, pt: { xs: 0, md: 1.5 }, pb: { xs: 'calc(84px + env(safe-area-inset-bottom))', md: 2.5 } }}>
        <Box sx={{ display: 'flex', alignItems: 'flex-start', gap: 2 }}>
          <Box
            component="section"
            aria-label="文件浏览"
            onDragEnter={handleDragEnter}
            onDragOver={handleDragOver}
            onDragLeave={handleDragLeave}
            onDrop={handleDrop}
            sx={{
              position: 'relative',
              flex: 1,
              minWidth: 0,
              bgcolor: 'var(--md-sys-color-surface-container-low)',
              borderRadius: { xs: 0, md: '28px' },
              border: { md: '1px solid var(--md-sys-color-outline-variant)' },
              p: { xs: 2, sm: 3 },
              minHeight: { xs: 'calc(100dvh - 148px)', md: 'calc(100dvh - 96px)' },
            }}
          >
            <DragDropOverlay active={draggingOver} targetLabel={folderName} />

            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5, flexWrap: 'wrap' }}>
              <Breadcrumbs path={path} space={space} accountId={accountId} />
              {canUseShortcuts && (
                <FavoriteFolderButton space={space} path={path} onError={(message) => setSnack({ message, severity: 'error' })} />
              )}
            </Box>

            {foreign && (
              <Alert
                severity="info"
                sx={{ mt: 1.5, alignItems: 'center' }}
                action={
                  <Button color="inherit" size="small" onClick={() => navigate('/private')}>
                    返回我的空间
                  </Button>
                }
              >
                正在查看 <strong>{ownerName || accountId}</strong> 的空间，文件操作会作用于该账号。
              </Alert>
            )}

            <Typography
              component="p"
              variant="body2"
              role="status"
              aria-live="polite"
              color="text.secondary"
              className="md-tabular"
              sx={{ mt: 0.75, mb: 2, minHeight: 20 }}
            >
              {summary}
            </Typography>

            {publicPartial && (
              <Alert
                severity="info"
                role="status"
                sx={{ mb: 2, alignItems: 'center' }}
                action={
                  <Button
                    color="inherit"
                    size="small"
                    sx={{ whiteSpace: 'nowrap' }}
                    disabled={loadingMore}
                    onClick={() => void advanceDirectory()}
                  >
                    {loadingMore ? '正在扫描…' : '继续扫描'}
                  </Button>
                }
              >
                已扫描 {entries.length} 项，还有更多。排序和筛选作用于已扫描的范围。
              </Alert>
            )}

            {!error && (
              <BrowseToolbar
                filter={filter}
                sort={sort}
                order={order}
                view={view}
                infoOpen={infoOpen}
                canUpload={canUpload}
                canManage={canManage}
                onFilterChange={setFilter}
                onSortChange={chooseSort}
                onToggleOrder={() => setOrder((current) => (current === 'asc' ? 'desc' : 'asc'))}
                onViewChange={setView}
                onToggleInfo={() => setInfoOpen((current) => !current)}
                onRefresh={reload}
                onOpenMobileOptions={() => setMobileOptionsOpen(true)}
                onUploadFiles={() => openFilePicker({ space, path, accountId })}
                onUploadFolder={() => openFolderPicker({ space, path, accountId })}
                onOpenMkdir={() => setMkdirOpen(true)}
              />
            )}

            <SelectionBar
              selectedEntries={selectedEntries}
              allSelected={allDisplayedSelected}
              canMove={canMoveSelection}
              canDelete={canDeleteSelection}
              onClear={() => setSelected(new Set())}
              onToggleSelectAll={toggleSelectAll}
              onOpen={openEntry}
              onDownload={downloadEntry}
              onInfo={() => setInfoOpen(true)}
              onMove={() => setMoveFiles(selectedEntries as FileEntry[])}
              onDelete={() => setPendingDelete(selectedEntries)}
            />

            <Box className="visually-hidden" role="status" aria-live="polite">
              {query.trim() && !loading && !error ? `找到 ${folders.length + files.length} 项` : ''}
            </Box>

            {error && (
              <ErrorAlert sx={{ mb: 2 }} onRetry={reload}>
                {error}
              </ErrorAlert>
            )}

            {loading ? (
              <Box
                aria-hidden="true"
                sx={{
                  display: 'grid',
                  gap: 1.5,
                  gridTemplateColumns: view === 'grid' ? fileColumns : '1fr',
                }}
              >
                {Array.from({ length: view === 'grid' ? 8 : 5 }).map((_, index) => (
                  <Skeleton
                    key={index}
                    variant="rounded"
                    height={view === 'grid' ? 182 : 52}
                    sx={{ borderRadius: view === 'grid' ? '22px' : '14px', bgcolor: 'var(--md-sys-color-surface-container-high)' }}
                  />
                ))}
              </Box>
            ) : error ? null : folders.length + files.length === 0 ? (
              <EmptyState
                icon={<FolderOpenRoundedIcon />}
                title={
                  publicPartial
                    ? '已扫描范围内暂无匹配'
                    : filtered
                      ? '没有匹配的项目'
                      : atRoot && !rootMount
                        ? '此空间还没有挂载存储'
                        : '这个目录是空的'
                }
                description={
                  canUpload && !filtered && (rootMount || !atRoot) ? '拖拽文件或文件夹到此处，或点击左侧「+ 新建」开始上传。' : undefined
                }
                actions={
                  <>
                    {filtered && (
                      <Button variant="outlined" onClick={clearFilters}>
                        清除筛选
                      </Button>
                    )}
                    {!publicPartial && !filtered && atRoot && !rootMount && hasPermission(session, 'storage:manage') && (
                      <Button variant="contained" component={Link} to="/admin/storage">
                        管理存储
                      </Button>
                    )}
                  </>
                }
              />
            ) : view === 'list' ? (
              <Box>
                <Box
                  sx={{
                    display: { xs: 'none', lg: 'grid' },
                    gridTemplateColumns: '1fr 156px 104px 40px',
                    gap: 1.5,
                    px: 1.25,
                    py: 1,
                    color: 'var(--md-sys-color-on-surface-variant)',
                    fontSize: 12,
                    fontWeight: 600,
                    borderBottom: '1px solid var(--md-sys-color-outline-variant)',
                    mb: 0.5,
                  }}
                >
                  <Box component="span">名称</Box>
                  <Box component="span">修改时间</Box>
                  <Box component="span">大小</Box>
                  <Box component="span" />
                </Box>
                <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.25 }}>
                  {displayed.map((entry) => (
                    <FileCard
                      key={entryKey(entry)}
                      entry={entry}
                      path={path}
                      space={space}
                      view="list"
                      selected={selected.has(entryKey(entry))}
                      selectionMode={selected.size > 0}
                      onOpen={() => openEntry(entry)}
                      onToggleSelect={() => toggleSelect(entryKey(entry))}
                      onOpenMenu={(anchorEl) => setContextMenu({ entry, anchorEl })}
                      onContextMenu={(position) => setContextMenu({ entry, position })}
                    />
                  ))}
                </Box>
              </Box>
            ) : (
              <Box sx={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
                {folders.length > 0 && (
                  <Box component="section" aria-labelledby="folders-title">
                    <Typography
                      component="h2"
                      variant="overline"
                      id="folders-title"
                      sx={{ display: 'block', mb: 1.25, color: 'var(--md-sys-color-on-surface-variant)' }}
                    >
                      文件夹
                    </Typography>
                    <Box sx={{ display: 'grid', gridTemplateColumns: folderColumns, gap: 1.5 }}>
                      {folders.map((entry) => (
                        <FileCard
                          key={entryKey(entry)}
                          entry={entry}
                          path={path}
                          space={space}
                          view="grid"
                          selected={selected.has(entryKey(entry))}
                          selectionMode={selected.size > 0}
                          onOpen={() => openEntry(entry)}
                          onToggleSelect={() => toggleSelect(entryKey(entry))}
                          onOpenMenu={(anchorEl) => setContextMenu({ entry, anchorEl })}
                          onContextMenu={(position) => setContextMenu({ entry, position })}
                        />
                      ))}
                    </Box>
                  </Box>
                )}

                {files.length > 0 && (
                  <Box component="section" aria-labelledby="files-title">
                    <Typography
                      component="h2"
                      variant="overline"
                      id="files-title"
                      sx={{ display: 'block', mb: 1.25, color: 'var(--md-sys-color-on-surface-variant)' }}
                    >
                      文件
                    </Typography>
                    <Box sx={{ display: 'grid', gridTemplateColumns: fileColumns, gap: 1.5 }}>
                      {files.map((entry) => (
                        <FileCard
                          key={entryKey(entry)}
                          entry={entry}
                          path={path}
                          space={space}
                          view="grid"
                          selected={selected.has(entryKey(entry))}
                          selectionMode={selected.size > 0}
                          onOpen={() => openEntry(entry)}
                          onToggleSelect={() => toggleSelect(entryKey(entry))}
                          onOpenMenu={(anchorEl) => setContextMenu({ entry, anchorEl })}
                          onContextMenu={(position) => setContextMenu({ entry, position })}
                        />
                      ))}
                    </Box>
                  </Box>
                )}
              </Box>
            )}

            {(privateSpace ? cursor : displayed.length < matched.length) && (
              <Box sx={{ display: 'grid', placeItems: 'center', py: 3.5 }}>
                <Button
                  variant="outlined"
                  disabled={loadingMore}
                  onClick={() => {
                    if (privateSpace) void advanceDirectory();
                    else setDisplayLimit((limit) => limit + DISPLAY_PAGE_SIZE);
                  }}
                >
                  {loadingMore ? '正在加载…' : '加载更多'}
                </Button>
              </Box>
            )}

            {readme && <ReadmePanel content={readme} title="目录说明（README.md）" />}

            {mobileOptionsOpen && (
              <BrowseOptionsDialog
                options={{ sort, order, filter }}
                onClose={() => setMobileOptionsOpen(false)}
                onApply={(options) => {
                  setSort(options.sort);
                  setOrder(options.order);
                  setFilter(options.filter);
                  setMobileOptionsOpen(false);
                }}
              />
            )}
          </Box>

          {infoOpen && !stackedInfo && (
            <Box
              component="aside"
              aria-label="详情面板"
              className="md-fade-in"
              sx={{
                width: 316,
                flexShrink: 0,
                position: 'sticky',
                top: 82,
                minHeight: 'calc(100dvh - 104px)',
                maxHeight: 'calc(100dvh - 104px)',
                overflowY: 'auto',
                borderRadius: '28px',
                border: '1px solid var(--md-sys-color-outline-variant)',
                scrollbarWidth: 'none',
                bgcolor: 'var(--md-sys-color-surface-container-low)',
              }}
            >
              {details}
            </Box>
          )}
        </Box>

        <EntryContextMenu
          state={contextMenu}
          space={space}
          canDelete={Boolean(contextMenu && canManage && !isMountEntry(contextMenu.entry))}
          canShare={Boolean(canShare && contextMenu?.entry.type === 'file')}
          canPublish={Boolean(canPublish && contextMenu?.entry.type === 'file')}
          canMove={Boolean(privateSpace && canManage && contextMenu?.entry.type === 'file' && contextMenu.entry.version)}
          selected={Boolean(contextMenu && selected.has(entryKey(contextMenu.entry)))}
          onClose={() => setContextMenu(null)}
          onOpen={openEntry}
          onDownload={downloadEntry}
          onCopyLink={(entry) => void copyLink(entry)}
          onShare={shareFile}
          onPublish={publishFile}
          onMove={(entry) => setMoveFiles([entry])}
          onToggleSelect={(entry) => toggleSelect(entryKey(entry))}
          onInfo={(entry) => {
            setSelected(new Set([entryKey(entry)]));
            setInfoOpen(true);
          }}
          onDelete={(entry) => setPendingDelete([entry])}
        />

        <PreviewDialog
          file={preview}
          path={path}
          space={space}
          navigation={adjacentPreview}
          onClose={() => setPreview(null)}
          actions={
            preview && (canShare || canPublish) ? (
              <>
                {canShare && (
                  <Button size="small" variant="outlined" onClick={() => shareFile(preview)}>
                    分享
                  </Button>
                )}
                {canPublish && (
                  <Button size="small" variant="outlined" onClick={() => publishFile(preview)}>
                    发布
                  </Button>
                )}
              </>
            ) : null
          }
        />

        {canShare && shareTarget && <ShareDialog {...shareTarget} onClose={() => setShareTarget(null)} />}

        {privateSpace && canManage && moveFiles && (
          <MoveDialog
            path={path}
            files={moveFiles}
            onClose={() => setMoveFiles(null)}
            onMoved={() => {
              setMoveFiles(null);
              setSelected(new Set());
              setSnack({ message: '文件位置已更新', severity: 'success' });
              reload();
            }}
          />
        )}

        {canPublish && publishTarget && (
          <PublishDialog
            {...publishTarget}
            onClose={() => setPublishTarget(null)}
            onQueued={() => {
              setPublishTarget(null);
              setSnack({ message: '文件已加入发布队列', severity: 'success', queued: true });
            }}
          />
        )}

        <Dialog
          open={infoOpen && stackedInfo}
          onClose={() => setInfoOpen(false)}
          fullWidth
          maxWidth="xs"
          aria-labelledby="details-panel-title"
        >
          {details}
        </Dialog>

        <MkdirDialog
          open={canManage && mkdirOpen}
          value={folderNameInput}
          creating={creating}
          onChange={setFolderNameInput}
          onClose={() => setMkdirOpen(false)}
          onCreate={() => void createFolder()}
        />

        <DeleteConfirmDialog
          entries={canManage ? pendingDelete : null}
          deleting={deleting}
          onClose={() => setPendingDelete(null)}
          onConfirm={() => void confirmDelete()}
        />

        <Snackbar
          open={Boolean(snack)}
          autoHideDuration={4000}
          onClose={() => setSnack(null)}
          anchorOrigin={{ vertical: 'bottom', horizontal: 'center' }}
          sx={{ bottom: { xs: 'calc(78px + env(safe-area-inset-bottom))', md: 24 } }}
        >
          <Alert
            severity={snack?.severity ?? 'info'}
            onClose={() => setSnack(null)}
            variant="filled"
            action={
              snack?.queued ? (
                <Button component={Link} to="/publish" size="small" color="inherit">
                  查看任务
                </Button>
              ) : undefined
            }
          >
            {snack?.message}
          </Alert>
        </Snackbar>
      </Box>
    </AccountScopeContext.Provider>
  );
}
