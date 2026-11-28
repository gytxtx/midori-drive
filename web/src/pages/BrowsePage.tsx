import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
  Alert,
  Box,
  Button,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogContentText,
  DialogTitle,
  Divider,
  Fab,
  IconButton,
  Menu,
  MenuItem,
  Skeleton,
  Snackbar,
  TextField,
  Tooltip,
  Typography,
  useMediaQuery,
  useTheme,
} from '@mui/material';
import AddRoundedIcon from '@mui/icons-material/AddRounded';
import ArrowDownwardRoundedIcon from '@mui/icons-material/ArrowDownwardRounded';
import ArrowUpwardRoundedIcon from '@mui/icons-material/ArrowUpwardRounded';
import CheckRoundedIcon from '@mui/icons-material/CheckRounded';
import CloseRoundedIcon from '@mui/icons-material/CloseRounded';
import CreateNewFolderRoundedIcon from '@mui/icons-material/CreateNewFolderRounded';
import DeleteOutlineRoundedIcon from '@mui/icons-material/DeleteOutlineRounded';
import DownloadRoundedIcon from '@mui/icons-material/DownloadRounded';
import FolderOpenRoundedIcon from '@mui/icons-material/FolderOpenRounded';
import DriveFileMoveOutlinedIcon from '@mui/icons-material/DriveFileMoveOutlined';
import GridViewRoundedIcon from '@mui/icons-material/GridViewRounded';
import InfoOutlinedIcon from '@mui/icons-material/InfoOutlined';
import OpenInNewRoundedIcon from '@mui/icons-material/OpenInNewRounded';
import RefreshRoundedIcon from '@mui/icons-material/RefreshRounded';
import ViewListRoundedIcon from '@mui/icons-material/ViewListRounded';
import { api, deleteJson, postJson } from '../api';
import { errorMessage } from '../errors';
import { hasPermission, useSession } from '../session';
import type { Entry, FileEntry, ListResponse, Space, Stats } from '../types';
import { browseUrl, driveApi, fileKind, fileUrl, formatBytes, joinPath, withAccount } from '../util';
import { AccountScopeContext } from '../account-scope';
import Breadcrumbs from '../components/Breadcrumbs';
import FileCard, { type ViewMode } from '../components/FileCard';
import DetailsPanel from '../components/DetailsPanel';
import PreviewDialog from '../components/PreviewDialog';
import ReadmePanel from '../components/ReadmePanel';
import Uploader from '../components/Uploader';
import ShareDialog from '../components/ShareDialog';
import PublishDialog from '../components/PublishDialog';
import MoveDialog from '../components/MoveDialog';
import PublicSearch from '../components/PublicSearch';
import FavoriteFolderButton from '../components/FavoriteFolderButton';

type SortKey = 'name' | 'modified' | 'size';
type SortOrder = 'asc' | 'desc';
type FilterKey = 'all' | 'folder' | 'image' | 'video' | 'audio' | 'doc' | 'archive';

const FILTERS: { key: FilterKey; label: string }[] = [
  { key: 'all', label: '全部' },
  { key: 'folder', label: '文件夹' },
  { key: 'image', label: '图片' },
  { key: 'video', label: '视频' },
  { key: 'audio', label: '音频' },
  { key: 'doc', label: '文档' },
  { key: 'archive', label: '压缩包' },
];

const folderColumns = { xs: 'repeat(2, minmax(0, 1fr))', sm: 'repeat(auto-fill, minmax(220px, 1fr))' };
const fileColumns = { xs: 'repeat(2, minmax(0, 1fr))', sm: 'repeat(auto-fill, minmax(168px, 1fr))' };
const sortLabels: Record<SortKey, string> = { name: '名称', modified: '时间', size: '大小' };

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

function matchesFilter(entry: Entry, filter: FilterKey): boolean {
  if (filter === 'all') return true;
  const kind = entry.type === 'folder' ? 'folder' : fileKind(entry.name, entry.contentType);
  if (filter === 'folder') return kind === 'folder';
  if (filter === 'doc') return kind === 'markdown' || kind === 'text' || kind === 'pdf';
  if (filter === 'archive') return kind === 'archive' || kind === 'apk';
  return kind === filter;
}

function entryKey(entry: Entry): string {
  return `${entry.type}:${entry.name}`;
}

export default function BrowsePage({ space }: { space: Space }) {
  const params = useParams();
  const navigate = useNavigate();
  const theme = useTheme();
  const stackedInfo = useMediaQuery(theme.breakpoints.down('lg'));
  const { session } = useSession();
  const privateSpace = space === 'private';
  const [searchParams, setSearchParams] = useSearchParams();
  const accountId = privateSpace ? (searchParams.get('account') ?? undefined) : undefined;
  const foreign = Boolean(
    session.authenticated && session.role === 'administrator' && session.id
      && accountId && accountId !== session.id,
  );
  const atRoot = !(params['*'] ?? '').split('/').filter(Boolean).length;
  const canManage = !atRoot && hasPermission(session, `${space}:manage`);
  const canUpload = !atRoot && hasPermission(session, `${space}:upload`);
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
      .then((account) => { if (!cancelled) setOwnerName(account.displayName || account.username); })
      .catch(() => { if (!cancelled) setOwnerName(accountId); });
    return () => { cancelled = true; };
  }, [accountId, foreign]);

  const path = useMemo(() => (params['*'] ?? '').split('/').filter(Boolean).join('/'), [params]);
  const folderName = path ? (path.split('/').pop() ?? spaceLabel) : spaceLabel;

  const query = searchParams.get('q') ?? '';
  const setQuery = useCallback(
    (value: string) => {
      const next = new URLSearchParams(searchParams);
      if (value) next.set('q', value);
      else next.delete('q');
      setSearchParams(next, { replace: true });
    },
    [searchParams, setSearchParams],
  );

  const [entries, setEntries] = useState<Entry[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [stats, setStats] = useState<Stats | null>(null);
  const [readme, setReadme] = useState<string | null>(null);
  const [reloadToken, setReloadToken] = useState(0);

  const [filter, setFilter] = useState<FilterKey>('all');
  const [sort, setSort] = useState<SortKey>(initialSort);
  const [order, setOrder] = useState<SortOrder>(initialOrder);
  const [view, setView] = useState<ViewMode>(initialView);
  const [sortAnchor, setSortAnchor] = useState<HTMLElement | null>(null);

  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const [infoOpen, setInfoOpen] = useState(false);

  const [preview, setPreview] = useState<FileEntry | null>(null);
  const [shareTarget, setShareTarget] = useState<{ file: FileEntry; path: string } | null>(null);
  const [publishTarget, setPublishTarget] = useState<{ file: FileEntry; path: string } | null>(null);
  const [moveFiles, setMoveFiles] = useState<FileEntry[] | null>(null);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [uploadBusy, setUploadBusy] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<Entry[] | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [mkdirOpen, setMkdirOpen] = useState(false);
  const [folderNameInput, setFolderNameInput] = useState('');
  const [creating, setCreating] = useState(false);
  const [snack, setSnack] = useState<{ message: string; severity: 'success' | 'error'; queued?: boolean } | null>(null);

  useEffect(() => {
    localStorage.setItem('md-view', view);
  }, [view]);

  useEffect(() => {
    localStorage.setItem('md-sort', sort);
    localStorage.setItem('md-order', order);
  }, [sort, order]);

  useEffect(() => {
    setSelected(new Set());
    setFilter('all');
    setInfoOpen(false);
    setPreview(null);
    setUploadOpen(false);
    setUploadBusy(false);
    setShareTarget(null);
    setPublishTarget(null);
    setMoveFiles(null);
    setPendingDelete(null);
    setDeleting(false);
    setMkdirOpen(false);
    setFolderNameInput('');
    window.scrollTo({ top: 0 });
  }, [path]);

  useEffect(() => {
    setSelected(new Set());
  }, [query, filter]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    setEntries([]);
    setCursor(null);
    api<ListResponse>(withAccount(`${driveApi(space, 'list')}?path=${encodeURIComponent(path)}`, accountId))
      .then((response) => {
        if (cancelled) return;
        setEntries(response.entries);
        setCursor(response.cursor);
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(errorMessage(err, '目录加载失败'));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [path, reloadToken, space, accountId]);

  const freshStatsRef = useRef(false);
  useEffect(() => {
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
  }, [path, reloadToken, space, accountId]);

  useEffect(() => {
    let cancelled = false;
    setReadme(null);
    api<{ content: string }>(withAccount(`${driveApi(space, 'readme')}?path=${encodeURIComponent(path)}`, accountId))
      .then((value) => {
        if (!cancelled) setReadme(value.content);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [path, reloadToken, space, accountId]);

  const reload = useCallback(() => {
    freshStatsRef.current = true;
    setReloadToken((value) => value + 1);
    window.dispatchEvent(new Event('md-stats-changed'));
  }, []);

  const loadingMoreRef = useRef(false);
  const pathRef = useRef(path);
  pathRef.current = path;
  const loadMore = useCallback(async () => {
    if (!cursor || loadingMoreRef.current) return;
    const requestPath = path;
    loadingMoreRef.current = true;
    setLoadingMore(true);
    try {
      const response = await api<ListResponse>(
        withAccount(
          `${driveApi(space, 'list')}?path=${encodeURIComponent(requestPath)}&cursor=${encodeURIComponent(cursor)}`,
          accountId,
        ),
      );
      if (pathRef.current !== requestPath) return;
      setEntries((current) => [...current, ...response.entries]);
      setCursor(response.cursor);
    } catch (err) {
      if (pathRef.current !== requestPath) return;
      setSnack({ message: errorMessage(err, '加载失败'), severity: 'error' });
    } finally {
      loadingMoreRef.current = false;
      setLoadingMore(false);
    }
  }, [cursor, path, space, accountId]);

  const sentinelRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!cursor) return;
    const element = sentinelRef.current;
    if (!element) return;
    const observer = new IntersectionObserver(
      (records) => {
        if (records[0]?.isIntersecting) void loadMore();
      },
      { rootMargin: '400px' },
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, [cursor, loadMore]);

  const { folders, files } = useMemo(() => {
    const keyword = query.trim().toLowerCase();
    const filtered = entries.filter(
      (entry) => matchesFilter(entry, filter) && (!keyword || entry.name.toLowerCase().includes(keyword)),
    );
    const direction = order === 'asc' ? 1 : -1;
    const sorted = [...filtered].sort((a, b) => {
      if (sort === 'name') {
        return a.name.localeCompare(b.name, 'zh-CN', { numeric: true, sensitivity: 'base' }) * direction;
      }
      const aValue = a.type === 'file' ? (sort === 'size' ? a.size : new Date(a.modified).getTime()) : -1;
      const bValue = b.type === 'file' ? (sort === 'size' ? b.size : new Date(b.modified).getTime()) : -1;
      return (aValue - bValue) * direction;
    });
    return {
      folders: sorted.filter((entry) => entry.type === 'folder'),
      files: sorted.filter((entry) => entry.type === 'file'),
    };
  }, [entries, filter, order, query, sort]);

  const folderCount = entries.filter((entry) => entry.type === 'folder').length;
  const fileCount = entries.length - folderCount;
  const selectedEntries = useMemo(() => entries.filter((entry) => selected.has(entryKey(entry))), [entries, selected]);
  const filtered = Boolean(query.trim()) || filter !== 'all';

  const toggleSelect = (name: string) => {
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(name)) next.delete(name);
      else next.add(name);
      return next;
    });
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
    try {
      await navigator.clipboard.writeText(`${window.location.origin}${fileUrl(joinPath(path, entry.name), false, space, accountId)}`);
      setSnack({ message: '链接已复制', severity: 'success' });
    } catch {
      setSnack({ message: '复制失败', severity: 'error' });
    }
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
    setSortAnchor(null);
  };

  const confirmDelete = async () => {
    const items = pendingDelete ?? [];
    if (items.length === 0) return;
    setDeleting(true);
    try {
      const results = await Promise.allSettled(
        items.map((entry) =>
          deleteJson(withAccount(driveApi(space, 'file'), accountId), { path: joinPath(path, entry.name), folder: entry.type === 'folder' }),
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

  const handleUploaded = useCallback(() => reload(), [reload]);
  const visibleFolder = !loading && !error;
  const remoteSearch = !privateSpace && query.trim();
  useEffect(() => {
    if (canUseShortcuts && !foreign && visibleFolder && !remoteSearch) {
      void postJson('/api/folder-shortcuts', { space, path, action: 'visit' }).catch(() => undefined);
    }
  }, [canUseShortcuts, foreign, visibleFolder, remoteSearch, space, path]);

  const previewIndex = preview ? files.findIndex((file) => file.name === preview.name) : -1;
  const adjacentPreview = previewIndex < 0 ? undefined : {
    previous: previewIndex > 0 ? () => setPreview(files[previewIndex - 1]) : undefined,
    next: previewIndex + 1 < files.length ? () => setPreview(files[previewIndex + 1]) : undefined,
  };
  const canMoveSelection = privateSpace && canManage && selectedEntries.length > 0 && selectedEntries.length <= 100
    && selectedEntries.every((entry) => entry.type === 'file' && entry.version);

  const summary = error
    ? '目录加载失败'
    : loading
      ? '正在加载…'
      : filtered
        ? `显示 ${folders.length + files.length} / ${entries.length} 项${cursor ? '（仅已加载部分）' : ''}`
        : `本级 ${folderCount} 个文件夹 · ${fileCount} 个文件${cursor ? '（已加载页）' : ''}${
            stats
              ? ` · 含子目录 ${stats.folders} 个文件夹 · ${stats.files} 个文件 · ${formatBytes(stats.bytes)}${stats.complete ? '' : '（部分）'}`
              : ''
          }`;

  const sortMenu = (
    <Menu
      anchorEl={sortAnchor}
      open={Boolean(sortAnchor)}
      onClose={() => setSortAnchor(null)}
      anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }}
      transformOrigin={{ vertical: 'top', horizontal: 'right' }}
      MenuListProps={{ 'aria-label': '排序方式' }}
    >
      {(['name', 'modified', 'size'] as SortKey[]).map((key) => (
        <MenuItem key={key} selected={sort === key} onClick={() => chooseSort(key)}>
          <Box sx={{ flex: 1 }}>{sortLabels[key]}</Box>
          {sort === key &&
            (order === 'asc' ? <ArrowUpwardRoundedIcon fontSize="small" /> : <ArrowDownwardRoundedIcon fontSize="small" />)}
          {sort !== key && <CheckRoundedIcon fontSize="small" sx={{ opacity: 0 }} />}
        </MenuItem>
      ))}
      <Divider sx={{ my: 0.5 }} />
      <MenuItem
        onClick={() => {
          setOrder((current) => (current === 'asc' ? 'desc' : 'asc'));
          setSortAnchor(null);
        }}
      >
        <Box sx={{ flex: 1 }}>{order === 'asc' ? '改为降序' : '改为升序'}</Box>
        {order === 'asc' ? <ArrowDownwardRoundedIcon fontSize="small" /> : <ArrowUpwardRoundedIcon fontSize="small" />}
      </MenuItem>
    </Menu>
  );

  const details = (
    <DetailsPanel
      folderName={folderName}
      path={path}
      space={space}
      stats={stats}
      folderCount={folderCount}
      fileCount={fileCount}
      selected={selectedEntries}
      admin={canManage}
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

  if (remoteSearch) return <PublicSearch key={JSON.stringify([path, remoteSearch])} path={path} query={remoteSearch} />;

  return (
    <AccountScopeContext.Provider value={accountId}>
    <Box sx={{ px: { xs: 0, md: 2 }, pt: { xs: 0, md: 2 }, pb: { xs: '84px', md: 2 } }}>
      <Box sx={{ display: 'flex', alignItems: 'flex-start', gap: 2 }}>
        <Box
          component="section"
          aria-label="文件浏览"
          sx={{
            flex: 1,
            minWidth: 0,
            bgcolor: 'var(--md-sys-color-surface-container-low)',
            borderRadius: { xs: 0, md: '28px' },
            p: { xs: 2, sm: 3 },
            pb: canUpload ? { xs: 12, sm: 10, md: 8 } : { xs: 2, sm: 3 },
            minHeight: { xs: 'calc(100dvh - 148px)', md: 'calc(100dvh - 84px)' },
          }}
        >
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 2, flexWrap: 'wrap' }}>
            <Breadcrumbs path={path} space={space} accountId={accountId} />
            {canUseShortcuts && <FavoriteFolderButton space={space} path={path}
              onError={(message) => setSnack({ message, severity: 'error' })} />}
          </Box>

          {foreign && (
            <Alert
              severity="info"
              sx={{ mt: 1.5, alignItems: 'center' }}
              action={<Button color="inherit" size="small" onClick={() => navigate('/private')}>返回我的空间</Button>}
            >
              正在查看 <strong>{ownerName || accountId}</strong> 的空间，文件操作会作用于该账号。
            </Alert>
          )}

          <Typography
            component="p"
            variant="body2"
            role="status"
            color="text.secondary"
            sx={{ mt: { xs: 0.5, md: 1 }, mb: { xs: 2, md: 2.5 }, minHeight: 20 }}
          >
            {summary}
          </Typography>

          {selected.size > 0 ? (
            <Box
              role="toolbar"
              aria-label="已选项目操作"
              className="md-fade-in"
              sx={{
                display: 'flex',
                alignItems: 'center',
                gap: 0.5,
                minHeight: 56,
                px: { xs: 0.5, sm: 1.5 },
                mb: { xs: 2, md: 2.5 },
                borderRadius: 999,
                bgcolor: 'var(--md-sys-color-secondary-container)',
                color: 'var(--md-sys-color-on-secondary-container)',
              }}
            >
              <IconButton onClick={() => setSelected(new Set())} aria-label="取消选择" sx={{ color: 'inherit' }}>
                <CloseRoundedIcon />
              </IconButton>
              <Typography sx={{ flex: 1, minWidth: 0, fontSize: '0.875rem', fontWeight: 500, whiteSpace: 'nowrap' }}>
                {selected.size} 项已选
              </Typography>
              {selectedEntries.length === 1 && (
                <Tooltip title={selectedEntries[0].type === 'folder' ? '打开' : '预览'}>
                  <IconButton onClick={() => openEntry(selectedEntries[0])} aria-label="打开" sx={{ color: 'inherit' }}>
                    <OpenInNewRoundedIcon />
                  </IconButton>
                </Tooltip>
              )}
              {selectedEntries.length === 1 && selectedEntries[0].type === 'file' && (
                <Tooltip title="下载">
                  <IconButton onClick={() => downloadEntry(selectedEntries[0])} aria-label="下载" sx={{ color: 'inherit' }}>
                    <DownloadRoundedIcon />
                  </IconButton>
                </Tooltip>
              )}
              <Tooltip title="详情">
                <IconButton onClick={() => setInfoOpen(true)} aria-label="查看详情" sx={{ color: 'inherit' }}>
                  <InfoOutlinedIcon />
                </IconButton>
              </Tooltip>
              {canMoveSelection && (
                <Tooltip title="移动所选">
                  <IconButton aria-label="移动所选" onClick={() => setMoveFiles(selectedEntries as FileEntry[])} sx={{ color: 'inherit' }}>
                    <DriveFileMoveOutlinedIcon />
                  </IconButton>
                </Tooltip>
              )}
              {canManage && (
                <Tooltip title="删除">
                  <IconButton
                    onClick={() => setPendingDelete(selectedEntries)}
                    aria-label="删除所选"
                    sx={{ color: 'inherit' }}
                  >
                    <DeleteOutlineRoundedIcon />
                  </IconButton>
                </Tooltip>
              )}
            </Box>
          ) : (
            <Box
              sx={{
                display: 'flex',
                flexDirection: { xs: 'column', md: 'row' },
                alignItems: { md: 'center' },
                gap: 1,
                mb: { xs: 2, md: 2.5 },
              }}
            >
              <Box
                className="md-hscroll"
                role="group"
                aria-label="按类型筛选"
                sx={{ display: 'flex', gap: 1, overflowX: 'auto', flex: 1, minWidth: 0, py: 0.5 }}
              >
                {FILTERS.map((item) => {
                  const active = filter === item.key;
                  return (
                    <Box
                      key={item.key}
                      component="button"
                      type="button"
                      onClick={() => setFilter(item.key)}
                      aria-pressed={active}
                      sx={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 0.5,
                        height: 36,
                        px: 2,
                        flexShrink: 0,
                        border: '1px solid',
                        borderColor: active ? 'transparent' : 'var(--md-sys-color-outline-variant)',
                        borderRadius: '12px',
                        bgcolor: active ? 'var(--md-sys-color-secondary-container)' : 'transparent',
                        color: active ? 'var(--md-sys-color-on-secondary-container)' : 'var(--md-sys-color-on-surface-variant)',
                        font: 'inherit',
                        fontSize: '0.875rem',
                        fontWeight: 500,
                        whiteSpace: 'nowrap',
                        cursor: 'pointer',
                        transition: 'background-color 150ms ease, color 150ms ease',
                        '&:hover': {
                          bgcolor: active
                            ? 'color-mix(in srgb, var(--md-sys-color-on-secondary-container) 8%, var(--md-sys-color-secondary-container))'
                            : 'var(--md-sys-color-surface-container-high)',
                        },
                        '&:focus-visible': {
                          outline: '2px solid var(--md-sys-color-primary)',
                          outlineOffset: 2,
                        },
                      }}
                    >
                      {active && <CheckRoundedIcon sx={{ fontSize: 18 }} />}
                      {item.label}
                    </Box>
                  );
                })}
              </Box>

              <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5, flexShrink: 0, ml: 'auto' }}>
                <Box
                  component="button"
                  type="button"
                  onClick={(event) => setSortAnchor(event.currentTarget)}
                  aria-label={`排序：${sortLabels[sort]}，${order === 'asc' ? '升序' : '降序'}`}
                  sx={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 0.5,
                    height: 40,
                    px: 2,
                    border: 0,
                    borderRadius: 999,
                    bgcolor: 'var(--md-sys-color-surface-container-high)',
                    color: 'var(--md-sys-color-on-surface)',
                    font: 'inherit',
                    fontSize: '0.875rem',
                    fontWeight: 500,
                    cursor: 'pointer',
                    flexShrink: 0,
                    '&:hover': { bgcolor: 'var(--md-sys-color-surface-container-highest)' },
                    '&:focus-visible': { outline: '2px solid var(--md-sys-color-primary)', outlineOffset: 2 },
                  }}
                >
                  {sortLabels[sort]}
                  {order === 'asc' ? (
                    <ArrowUpwardRoundedIcon sx={{ fontSize: 18 }} />
                  ) : (
                    <ArrowDownwardRoundedIcon sx={{ fontSize: 18 }} />
                  )}
                </Box>

                <Box sx={{ display: 'inline-flex', flexShrink: 0 }} role="group" aria-label="视图切换">
                  <Box
                    component="button"
                    type="button"
                    onClick={() => setView('list')}
                    aria-label="列表视图"
                    aria-pressed={view === 'list'}
                    sx={{
                      width: 48,
                      height: 40,
                      display: 'grid',
                      placeItems: 'center',
                      border: 0,
                      cursor: 'pointer',
                      borderRadius: '999px 12px 12px 999px',
                      bgcolor:
                        view === 'list'
                          ? 'var(--md-sys-color-primary)'
                          : 'var(--md-sys-color-secondary-container)',
                      color:
                        view === 'list'
                          ? 'var(--md-sys-color-on-primary)'
                          : 'var(--md-sys-color-on-secondary-container)',
                      transition: 'background-color 150ms ease, color 150ms ease',
                    }}
                  >
                    <ViewListRoundedIcon sx={{ fontSize: 20 }} />
                  </Box>
                  <Box
                    component="button"
                    type="button"
                    onClick={() => setView('grid')}
                    aria-label="网格视图"
                    aria-pressed={view === 'grid'}
                    sx={{
                      width: 48,
                      height: 40,
                      display: 'grid',
                      placeItems: 'center',
                      border: 0,
                      cursor: 'pointer',
                      borderRadius: '12px 999px 999px 12px',
                      bgcolor:
                        view === 'grid'
                          ? 'var(--md-sys-color-primary)'
                          : 'var(--md-sys-color-secondary-container)',
                      color:
                        view === 'grid'
                          ? 'var(--md-sys-color-on-primary)'
                          : 'var(--md-sys-color-on-secondary-container)',
                      transition: 'background-color 150ms ease, color 150ms ease',
                    }}
                  >
                    <GridViewRoundedIcon sx={{ fontSize: 20 }} />
                  </Box>
                </Box>

                <Tooltip title="刷新">
                  <IconButton onClick={reload} aria-label="刷新" size="small" sx={{ width: 40, height: 40 }}>
                    <RefreshRoundedIcon sx={{ fontSize: 21 }} />
                  </IconButton>
                </Tooltip>

                <Tooltip title={infoOpen ? '隐藏详情' : '显示详情'}>
                  <IconButton
                    onClick={() => setInfoOpen((current) => !current)}
                    aria-label="详情"
                    aria-pressed={infoOpen}
                    size="small"
                    sx={{
                      display: { xs: 'none', md: 'inline-flex' },
                      width: 40,
                      height: 40,
                      bgcolor: infoOpen ? 'var(--md-sys-color-secondary-container)' : 'transparent',
                      color: infoOpen ? 'var(--md-sys-color-on-secondary-container)' : 'inherit',
                    }}
                  >
                    <InfoOutlinedIcon sx={{ fontSize: 21 }} />
                  </IconButton>
                </Tooltip>

                {canManage && (
                  <Tooltip title="新建文件夹">
                    <IconButton
                      onClick={() => setMkdirOpen(true)}
                      aria-label="新建文件夹"
                      size="small"
                      sx={{ width: 40, height: 40 }}
                    >
                      <CreateNewFolderRoundedIcon sx={{ fontSize: 21 }} />
                    </IconButton>
                  </Tooltip>
                )}
              </Box>
            </Box>
          )}

          <Box className="visually-hidden" role="status">
            {query.trim() && !loading && !error ? `找到 ${folders.length + files.length} 项` : ''}
          </Box>

          {error && (
            <Alert
              severity="error"
              sx={{ mb: 2 }}
              action={
                <Button color="inherit" size="small" onClick={reload}>
                  重试
                </Button>
              }
            >
              {error}
            </Alert>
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
                  height={view === 'grid' ? 176 : 56}
                  sx={{ borderRadius: view === 'grid' ? '28px' : '16px', bgcolor: 'var(--md-sys-color-surface-container-high)' }}
                />
              ))}
            </Box>
          ) : error ? null : folders.length + files.length === 0 ? (
            <Box
              sx={{
                textAlign: 'center',
                py: { xs: 6, sm: 9 },
                color: 'var(--md-sys-color-on-surface-variant)',
              }}
            >
              <FolderOpenRoundedIcon sx={{ fontSize: 64, color: 'var(--md-sys-color-primary)' }} />
              <Typography component="h2" variant="h6" sx={{ mt: 1.5, fontWeight: 500 }}>
                {filtered ? '没有匹配的文件' : '这个目录是空的'}
              </Typography>
              {filtered && (
                <Button onClick={clearFilters} sx={{ mt: 1.5 }}>
                  清除筛选
                </Button>
              )}
            </Box>
          ) : view === 'list' ? (
            <Box>
              <Box
                sx={{
                  display: { xs: 'none', lg: 'grid' },
                  gridTemplateColumns: '1fr 150px 100px 40px',
                  gap: 2,
                  px: 1,
                  py: 1,
                  color: 'var(--md-sys-color-on-surface-variant)',
                  fontSize: 12,
                  fontWeight: 600,
                }}
              >
                <Box component="span">名称</Box>
                <Box component="span">修改时间</Box>
                <Box component="span">大小</Box>
                <Box component="span" />
              </Box>
              <Box sx={{ display: 'flex', flexDirection: 'column' }}>
                {[...folders, ...files].map((entry) => (
                  <FileCard
                    key={entryKey(entry)}
                    entry={entry}
                    path={path}
                    space={space}
                    view="list"
                    admin={canManage}
                    selected={selected.has(entryKey(entry))}
                    selectionMode={selected.size > 0}
                    onOpen={() => openEntry(entry)}
                    onToggleSelect={() => toggleSelect(entryKey(entry))}
                    onInfo={() => {
                      setSelected(new Set([entryKey(entry)]));
                      setInfoOpen(true);
                    }}
                    onDelete={() => setPendingDelete([entry])}
                    onDownload={() => downloadEntry(entry)}
                    onShare={canShare && entry.type === 'file' ? () => shareFile(entry) : undefined}
                    onPublish={canPublish && entry.type === 'file' ? () => publishFile(entry) : undefined}
                    onMove={privateSpace && canManage && entry.type === 'file' && entry.version ? () => setMoveFiles([entry]) : undefined}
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
                    variant="body2"
                    id="folders-title"
                    sx={{ mb: 1.5, fontWeight: 500, color: 'var(--md-sys-color-on-surface-variant)' }}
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
                        admin={canManage}
                        selected={selected.has(entryKey(entry))}
                        selectionMode={selected.size > 0}
                        onOpen={() => openEntry(entry)}
                        onToggleSelect={() => toggleSelect(entryKey(entry))}
                        onInfo={() => {
                          setSelected(new Set([entryKey(entry)]));
                          setInfoOpen(true);
                        }}
                        onDelete={() => setPendingDelete([entry])}
                        onDownload={() => downloadEntry(entry)}
                      />
                    ))}
                  </Box>
                </Box>
              )}

              {files.length > 0 && (
                <Box component="section" aria-labelledby="files-title">
                  <Typography
                    component="h2"
                    variant="body2"
                    id="files-title"
                    sx={{ mb: 1.5, fontWeight: 500, color: 'var(--md-sys-color-on-surface-variant)' }}
                  >
                    文件
                  </Typography>
                  <Box sx={{ display: 'grid', gridTemplateColumns: fileColumns, gap: 1.5 }}>
                    {files.map((entry) => (
                      <FileCard
                        onShare={canShare ? () => shareFile(entry) : undefined}
                        onPublish={canPublish ? () => publishFile(entry) : undefined}
                        onMove={privateSpace && canManage && entry.version ? () => setMoveFiles([entry]) : undefined}
                        key={entryKey(entry)}
                        entry={entry}
                        path={path}
                        space={space}
                        view="grid"
                        admin={canManage}
                        selected={selected.has(entryKey(entry))}
                        selectionMode={selected.size > 0}
                        onOpen={() => openEntry(entry)}
                        onToggleSelect={() => toggleSelect(entryKey(entry))}
                        onInfo={() => {
                          setSelected(new Set([entryKey(entry)]));
                          setInfoOpen(true);
                        }}
                        onDelete={() => setPendingDelete([entry])}
                        onDownload={() => downloadEntry(entry)}
                      />
                    ))}
                  </Box>
                </Box>
              )}
            </Box>
          )}

          {cursor && (
            <Box ref={sentinelRef} sx={{ display: 'grid', placeItems: 'center', py: 4 }}>
              {loadingMore ? (
                <CircularProgress size={28} aria-label="正在加载更多" />
              ) : (
                <Button variant="outlined" onClick={() => void loadMore()}>
                  加载更多
                </Button>
              )}
            </Box>
          )}

          {readme && <ReadmePanel content={readme} title="目录说明 · README.md" />}
          {sortMenu}
        </Box>

        {infoOpen && !stackedInfo && (
          <Box
            component="aside"
            aria-label="详情面板"
            sx={{
              width: 320,
              flexShrink: 0,
              position: 'sticky',
              top: 84,
              minHeight: 'calc(100dvh - 96px)',
              maxHeight: 'calc(100dvh - 96px)',
              overflowY: 'auto',
              borderRadius: '28px',
              scrollbarWidth: 'none',
              bgcolor: 'var(--md-sys-color-surface-container-low)',
            }}
          >
            {details}
          </Box>
        )}
      </Box>

      <PreviewDialog
        file={preview}
        path={path}
        space={space}
        navigation={adjacentPreview}
        onClose={() => setPreview(null)}
        actions={preview && (canShare || canPublish) ? (
          <>
            {canShare && <Button onClick={() => shareFile(preview)}>分享文件</Button>}
            {canPublish && <Button onClick={() => publishFile(preview)}>发布到公开区</Button>}
          </>
        ) : null}
      />
      {canShare && shareTarget && <ShareDialog {...shareTarget} onClose={() => setShareTarget(null)} />}
      {privateSpace && canManage && moveFiles && <MoveDialog path={path} files={moveFiles} onClose={() => setMoveFiles(null)} onMoved={() => {
        setMoveFiles(null);
        setSelected(new Set());
        setSnack({ message: '文件位置已更新', severity: 'success' });
        reload();
      }} />}
      {canPublish && publishTarget && <PublishDialog {...publishTarget} onClose={() => setPublishTarget(null)} onQueued={() => {
        setPublishTarget(null);
        setSnack({ message: '文件已加入发布队列', severity: 'success', queued: true });
      }} />}

      <Dialog open={infoOpen && stackedInfo} onClose={() => setInfoOpen(false)} fullWidth maxWidth="xs" aria-label="详情">
        {details}
      </Dialog>

      <Dialog
        open={canUpload && uploadOpen}
        aria-labelledby="upload-dialog-title"
        onClose={(_event, reason) => {
          if (uploadBusy || reason === 'backdropClick') return;
          setUploadOpen(false);
        }}
        fullWidth
        maxWidth="sm"
      >
        <DialogTitle id="upload-dialog-title">上传到{spaceLabel} {path ? `/${path}` : '根目录'}</DialogTitle>
        <DialogContent>
          {!privateSpace && <Alert severity="warning" sx={{ mb: 2 }}>上传到公开区的文件可被任何访客浏览和下载。</Alert>}
          <Uploader path={path} space={space} onUploaded={handleUploaded} onBusyChange={setUploadBusy} />
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setUploadOpen(false)} disabled={uploadBusy}>
            {uploadBusy ? '上传中…' : '完成'}
          </Button>
        </DialogActions>
      </Dialog>

      <Dialog
        open={canManage && mkdirOpen}
        onClose={() => !creating && setMkdirOpen(false)}
        fullWidth
        maxWidth="xs"
        aria-labelledby="mkdir-dialog-title"
      >
        <DialogTitle id="mkdir-dialog-title">新建文件夹</DialogTitle>
        <DialogContent>
          <TextField
            autoFocus
            fullWidth
            label="文件夹名称"
            value={folderNameInput}
            onChange={(event) => setFolderNameInput(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !event.nativeEvent.isComposing && !creating) void createFolder();
            }}
            sx={{ mt: 1 }}
          />
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setMkdirOpen(false)} disabled={creating}>
            取消
          </Button>
          <Button variant="contained" onClick={createFolder} disabled={creating || !folderNameInput.trim()}>
            创建
          </Button>
        </DialogActions>
      </Dialog>

      <Dialog
        open={canManage && Boolean(pendingDelete?.length)}
        onClose={() => !deleting && setPendingDelete(null)}
        fullWidth
        maxWidth="xs"
        aria-labelledby="delete-dialog-title"
      >
        <DialogTitle id="delete-dialog-title">
          {pendingDelete && pendingDelete.length > 1
            ? `删除 ${pendingDelete.length} 项`
            : pendingDelete?.[0]?.type === 'folder'
              ? '删除文件夹'
              : '删除文件'}
        </DialogTitle>
        <DialogContent>
          <DialogContentText sx={{ overflowWrap: 'anywhere' }}>
            {pendingDelete && pendingDelete.length > 1
              ? `确定要删除所选的 ${pendingDelete.length} 项吗？此操作不可恢复。`
              : `确定要删除「${pendingDelete?.[0]?.name ?? ''}」吗？此操作不可恢复。`}
            {pendingDelete?.some((entry) => entry.type === 'folder') && ' 文件夹必须为空才能删除。'}
          </DialogContentText>
          {pendingDelete && pendingDelete.length > 1 && (
            <Box sx={{ mt: 1.5, maxHeight: 160, overflowY: 'auto', fontSize: 13, color: 'text.secondary' }}>
              {pendingDelete.map((entry) => (
                <Box key={entryKey(entry)} sx={{ overflowWrap: 'anywhere', py: 0.25 }}>
                  {entry.name}
                </Box>
              ))}
            </Box>
          )}
        </DialogContent>
        <DialogActions>
          <Button autoFocus onClick={() => setPendingDelete(null)} disabled={deleting}>
            取消
          </Button>
          <Button color="error" variant="contained" onClick={confirmDelete} disabled={deleting}>
            删除
          </Button>
        </DialogActions>
      </Dialog>

      {canUpload && (
        <Fab
          color="primary"
          variant="extended"
          onClick={() => setUploadOpen(true)}
          sx={{
            position: 'fixed',
            right: { xs: 16, sm: 24, md: 32 },
            bottom: { xs: 'calc(84px + env(safe-area-inset-bottom))', md: 32 },
            zIndex: 25,
          }}
        >
          <AddRoundedIcon sx={{ mr: 0.5 }} />
          上传
        </Fab>
      )}

      <Snackbar
        open={Boolean(snack)}
        autoHideDuration={4000}
        onClose={() => setSnack(null)}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'center' }}
        sx={{ bottom: { xs: canUpload ? 'calc(148px + env(safe-area-inset-bottom))' : undefined, md: 24 } }}
      >
        <Alert severity={snack?.severity ?? 'info'} onClose={() => setSnack(null)} variant="filled"
          action={snack?.queued ? <Button component={Link} to="/publish" size="small" color="inherit">查看任务</Button> : undefined}>
          {snack?.message}
        </Alert>
      </Snackbar>
    </Box>
    </AccountScopeContext.Provider>
  );
}
