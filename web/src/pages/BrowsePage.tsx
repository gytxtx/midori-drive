import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import {
  Alert,
  Box,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogContentText,
  DialogTitle,
  Fab,
  IconButton,
  InputAdornment,
  MenuItem,
  Select,
  Skeleton,
  Snackbar,
  TextField,
  ToggleButton,
  ToggleButtonGroup,
  Tooltip,
  Typography,
} from '@mui/material';
import AddRoundedIcon from '@mui/icons-material/AddRounded';
import ArrowUpwardRoundedIcon from '@mui/icons-material/ArrowUpwardRounded';
import ArrowDownwardRoundedIcon from '@mui/icons-material/ArrowDownwardRounded';
import CreateNewFolderRoundedIcon from '@mui/icons-material/CreateNewFolderRounded';
import GridViewRoundedIcon from '@mui/icons-material/GridViewRounded';
import ViewListRoundedIcon from '@mui/icons-material/ViewListRounded';
import RefreshRoundedIcon from '@mui/icons-material/RefreshRounded';
import SearchRoundedIcon from '@mui/icons-material/SearchRounded';
import FolderOpenRoundedIcon from '@mui/icons-material/FolderOpenRounded';
import { api, deleteJson, postJson } from '../api';
import { useSession } from '../session';
import type { Entry, ListResponse, Stats } from '../types';
import { browseUrl, formatBytes, joinPath } from '../util';
import Breadcrumbs from '../components/Breadcrumbs';
import FileCard from '../components/FileCard';
import FileTable from '../components/FileTable';
import PreviewDialog from '../components/PreviewDialog';
import ReadmePanel from '../components/ReadmePanel';
import Uploader from '../components/Uploader';

type SortKey = 'name' | 'modified' | 'size';
type SortOrder = 'asc' | 'desc';
type ViewMode = 'grid' | 'list';

function initialView(): ViewMode {
  return localStorage.getItem('md-view') === 'list' ? 'list' : 'grid';
}

export default function BrowsePage() {
  const params = useParams();
  const navigate = useNavigate();
  const { session } = useSession();
  const admin = session.authenticated;

  const path = useMemo(() => (params['*'] ?? '').split('/').filter(Boolean).join('/'), [params]);

  const [entries, setEntries] = useState<Entry[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [stats, setStats] = useState<Stats | null>(null);
  const [readme, setReadme] = useState<string | null>(null);
  const [reloadToken, setReloadToken] = useState(0);

  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<SortKey>('name');
  const [order, setOrder] = useState<SortOrder>('asc');
  const [view, setView] = useState<ViewMode>(initialView);

  const [preview, setPreview] = useState<Entry | null>(null);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [uploadBusy, setUploadBusy] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<Entry | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [mkdirOpen, setMkdirOpen] = useState(false);
  const [folderName, setFolderName] = useState('');
  const [creating, setCreating] = useState(false);
  const [snack, setSnack] = useState<{ message: string; severity: 'success' | 'error' } | null>(null);

  useEffect(() => {
    setQuery('');
  }, [path]);

  useEffect(() => {
    localStorage.setItem('md-view', view);
  }, [view]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    setEntries([]);
    setCursor(null);
    api<ListResponse>(`/api/list?path=${encodeURIComponent(path)}`)
      .then((response) => {
        if (cancelled) return;
        setEntries(response.entries);
        setCursor(response.cursor);
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(err instanceof Error ? err.message : '目录加载失败');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [path, reloadToken]);

  useEffect(() => {
    let cancelled = false;
    setStats(null);
    api<Stats>(`/api/size?path=${encodeURIComponent(path)}`)
      .then((value) => {
        if (!cancelled) setStats(value);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [path, reloadToken]);

  useEffect(() => {
    let cancelled = false;
    setReadme(null);
    api<{ content: string }>(`/api/readme?path=${encodeURIComponent(path)}`)
      .then((value) => {
        if (!cancelled) setReadme(value.content);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [path, reloadToken]);

  const reload = useCallback(() => setReloadToken((value) => value + 1), []);

  const loadMore = async () => {
    if (!cursor || loadingMore) return;
    setLoadingMore(true);
    try {
      const response = await api<ListResponse>(
        `/api/list?path=${encodeURIComponent(path)}&cursor=${encodeURIComponent(cursor)}`,
      );
      setEntries((current) => [...current, ...response.entries]);
      setCursor(response.cursor);
    } catch (err) {
      setSnack({ message: err instanceof Error ? err.message : '加载失败', severity: 'error' });
    } finally {
      setLoadingMore(false);
    }
  };

  const visible = useMemo(() => {
    const keyword = query.trim().toLowerCase();
    const filtered = keyword
      ? entries.filter((entry) => entry.name.toLowerCase().includes(keyword))
      : entries;
    const sorted = [...filtered].sort((a, b) => {
      if (a.type !== b.type) return a.type === 'folder' ? -1 : 1;
      if (sort === 'name') {
        return a.name.localeCompare(b.name, 'zh-CN', { numeric: true, sensitivity: 'base' });
      }
      if (sort === 'size') {
        return (a.type === 'file' ? a.size : -1) - (b.type === 'file' ? b.size : -1);
      }
      const aTime = a.type === 'file' ? new Date(a.modified).getTime() : 0;
      const bTime = b.type === 'file' ? new Date(b.modified).getTime() : 0;
      return aTime - bTime;
    });
    return order === 'asc' ? sorted : sorted.reverse();
  }, [entries, query, sort, order]);

  const folderCount = entries.filter((entry) => entry.type === 'folder').length;
  const fileCount = entries.length - folderCount;

  const openEntry = (entry: Entry) => {
    if (entry.type === 'folder') {
      navigate(browseUrl(joinPath(path, entry.name)));
      return;
    }
    setPreview(entry);
  };

  const confirmDelete = async () => {
    if (!pendingDelete) return;
    setDeleting(true);
    try {
      await deleteJson('/api/file', {
        path: joinPath(path, pendingDelete.name),
        folder: pendingDelete.type === 'folder',
      });
      setSnack({ message: '已删除', severity: 'success' });
      setPendingDelete(null);
      reload();
    } catch (err) {
      setSnack({ message: err instanceof Error ? err.message : '删除失败', severity: 'error' });
    } finally {
      setDeleting(false);
    }
  };

  const createFolder = async () => {
    const name = folderName.trim();
    if (!name) return;
    setCreating(true);
    try {
      await postJson('/api/mkdir', { path, name });
      setMkdirOpen(false);
      setFolderName('');
      setSnack({ message: '文件夹已创建', severity: 'success' });
      reload();
    } catch (err) {
      setSnack({ message: err instanceof Error ? err.message : '创建失败', severity: 'error' });
    } finally {
      setCreating(false);
    }
  };

  const title = path ? path.split('/').pop() : '全部文件';
  const summary = loading
    ? '正在加载…'
    : `${folderCount} 个文件夹 · ${fileCount} 个文件${
        stats ? ` · 合计 ${formatBytes(stats.bytes)}${stats.complete ? '' : '（部分）'}` : ''
      }`;

  return (
    <Box>
      <Box sx={{ mb: 2 }}>
        <Breadcrumbs path={path} />
        <Box sx={{ display: 'flex', alignItems: 'baseline', gap: 2, flexWrap: 'wrap', mt: 1 }}>
          <Typography variant="h4" sx={{ wordBreak: 'break-word' }}>
            {title}
          </Typography>
          <Typography variant="body2" color="text.secondary">
            {summary}
          </Typography>
        </Box>
      </Box>

      <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1, alignItems: 'center', mb: 2 }}>
        <TextField
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="在当前目录搜索"
          inputProps={{ 'aria-label': '在当前目录搜索' }}
          InputProps={{
            startAdornment: (
              <InputAdornment position="start">
                <SearchRoundedIcon fontSize="small" />
              </InputAdornment>
            ),
          }}
          sx={{ flex: { xs: '1 1 100%', sm: '0 1 260px' } }}
        />
        <Select
          value={sort}
          onChange={(event) => setSort(event.target.value as SortKey)}
          size="small"
          inputProps={{ 'aria-label': '排序方式' }}
          sx={{ minWidth: 104 }}
        >
          <MenuItem value="name">名称</MenuItem>
          <MenuItem value="modified">时间</MenuItem>
          <MenuItem value="size">大小</MenuItem>
        </Select>
        <Tooltip title={order === 'asc' ? '升序' : '降序'}>
          <IconButton
            onClick={() => setOrder((current) => (current === 'asc' ? 'desc' : 'asc'))}
            aria-label="切换排序方向"
          >
            {order === 'asc' ? <ArrowUpwardRoundedIcon /> : <ArrowDownwardRoundedIcon />}
          </IconButton>
        </Tooltip>
        <Box sx={{ flex: 1 }} />
        <ToggleButtonGroup
          exclusive
          value={view}
          onChange={(_event, value: ViewMode | null) => value && setView(value)}
          size="small"
          aria-label="视图切换"
        >
          <ToggleButton value="grid" aria-label="网格视图">
            <GridViewRoundedIcon fontSize="small" />
          </ToggleButton>
          <ToggleButton value="list" aria-label="列表视图">
            <ViewListRoundedIcon fontSize="small" />
          </ToggleButton>
        </ToggleButtonGroup>
        <Tooltip title="刷新">
          <IconButton onClick={reload} aria-label="刷新">
            <RefreshRoundedIcon />
          </IconButton>
        </Tooltip>
        {admin && (
          <Button startIcon={<CreateNewFolderRoundedIcon />} onClick={() => setMkdirOpen(true)}>
            新建文件夹
          </Button>
        )}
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
          sx={{
            display: 'grid',
            gap: { xs: 1.5, sm: 2 },
            gridTemplateColumns: { xs: 'repeat(auto-fill, minmax(150px, 1fr))', sm: 'repeat(auto-fill, minmax(190px, 1fr))' },
          }}
        >
          {Array.from({ length: 8 }).map((_, index) => (
            <Skeleton key={index} variant="rounded" height={146} />
          ))}
        </Box>
      ) : visible.length === 0 ? (
        <Box sx={{ textAlign: 'center', py: 10, color: 'text.secondary' }}>
          <FolderOpenRoundedIcon sx={{ fontSize: 56, opacity: 0.5 }} />
          <Typography sx={{ mt: 1 }}>{query ? '没有匹配的文件' : '这个目录是空的'}</Typography>
        </Box>
      ) : view === 'grid' ? (
        <Box
          sx={{
            display: 'grid',
            gap: { xs: 1.5, sm: 2 },
            gridTemplateColumns: { xs: 'repeat(auto-fill, minmax(150px, 1fr))', sm: 'repeat(auto-fill, minmax(190px, 1fr))' },
          }}
        >
          {visible.map((entry) => (
            <FileCard
              key={`${entry.type}:${entry.name}`}
              entry={entry}
              admin={admin}
              onOpen={() => openEntry(entry)}
              onDelete={() => setPendingDelete(entry)}
            />
          ))}
        </Box>
      ) : (
        <FileTable entries={visible} admin={admin} onOpen={openEntry} onDelete={setPendingDelete} />
      )}

      {cursor && (
        <Box sx={{ textAlign: 'center', mt: 3 }}>
          <Button variant="outlined" onClick={loadMore} disabled={loadingMore}>
            {loadingMore ? '加载中…' : '加载更多'}
          </Button>
        </Box>
      )}

      {readme && <ReadmePanel content={readme} title="目录说明 · README.md" />}

      <PreviewDialog
        file={preview && preview.type === 'file' ? preview : null}
        path={path}
        onClose={() => setPreview(null)}
      />

      <Dialog
        open={uploadOpen}
        onClose={(_event, reason) => {
          if (uploadBusy || reason === 'backdropClick') return;
          setUploadOpen(false);
        }}
        fullWidth
        maxWidth="sm"
      >
        <DialogTitle>上传到 {path ? `/${path}` : '根目录'}</DialogTitle>
        <DialogContent dividers>
          <Uploader path={path} onUploaded={reload} onBusyChange={setUploadBusy} />
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setUploadOpen(false)} disabled={uploadBusy}>
            {uploadBusy ? '上传中…' : '完成'}
          </Button>
        </DialogActions>
      </Dialog>

      <Dialog open={mkdirOpen} onClose={() => setMkdirOpen(false)} fullWidth maxWidth="xs">
        <DialogTitle>新建文件夹</DialogTitle>
        <DialogContent>
          <TextField
            autoFocus
            fullWidth
            label="文件夹名称"
            value={folderName}
            onChange={(event) => setFolderName(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') void createFolder();
            }}
            sx={{ mt: 1 }}
          />
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setMkdirOpen(false)}>取消</Button>
          <Button variant="contained" onClick={createFolder} disabled={creating || !folderName.trim()}>
            创建
          </Button>
        </DialogActions>
      </Dialog>

      <Dialog open={Boolean(pendingDelete)} onClose={() => setPendingDelete(null)} fullWidth maxWidth="xs">
        <DialogTitle>{pendingDelete?.type === 'folder' ? '删除文件夹' : '删除文件'}</DialogTitle>
        <DialogContent>
          <DialogContentText>
            确定要删除「{pendingDelete?.name}」吗？此操作不可恢复。
            {pendingDelete?.type === 'folder' && ' 文件夹必须为空才能删除。'}
          </DialogContentText>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setPendingDelete(null)}>取消</Button>
          <Button color="error" variant="contained" onClick={confirmDelete} disabled={deleting}>
            删除
          </Button>
        </DialogActions>
      </Dialog>

      {admin && (
        <Fab
          color="primary"
          variant="extended"
          onClick={() => setUploadOpen(true)}
          sx={{ position: 'fixed', right: { xs: 16, sm: 32 }, bottom: { xs: 16, sm: 32 }, zIndex: 20 }}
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
      >
        <Alert severity={snack?.severity ?? 'info'} onClose={() => setSnack(null)} variant="filled">
          {snack?.message}
        </Alert>
      </Snackbar>
    </Box>
  );
}
