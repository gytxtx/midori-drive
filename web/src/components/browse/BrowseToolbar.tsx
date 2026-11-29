import AddRoundedIcon from '@mui/icons-material/AddRounded';
import ArrowDownwardRoundedIcon from '@mui/icons-material/ArrowDownwardRounded';
import ArrowUpwardRoundedIcon from '@mui/icons-material/ArrowUpwardRounded';
import CheckRoundedIcon from '@mui/icons-material/CheckRounded';
import CreateNewFolderOutlinedIcon from '@mui/icons-material/CreateNewFolderOutlined';
import DriveFolderUploadOutlinedIcon from '@mui/icons-material/DriveFolderUploadOutlined';
import GridViewRoundedIcon from '@mui/icons-material/GridViewRounded';
import InfoOutlinedIcon from '@mui/icons-material/InfoOutlined';
import RefreshRoundedIcon from '@mui/icons-material/RefreshRounded';
import TuneRoundedIcon from '@mui/icons-material/TuneRounded';
import UploadFileOutlinedIcon from '@mui/icons-material/UploadFileOutlined';
import ViewListRoundedIcon from '@mui/icons-material/ViewListRounded';
import { Box, Button, Divider, IconButton, Menu, MenuItem, Tooltip } from '@mui/material';
import { useState } from 'react';
import type { FilterKey, SortKey, SortOrder } from '../../../../shared/browse';
import { motionAllowed } from '../../theme';
import type { ViewMode } from '../FileCard';

export const BROWSE_FILTERS: { key: FilterKey; label: string }[] = [
  { key: 'all', label: '全部' },
  { key: 'folder', label: '文件夹' },
  { key: 'image', label: '图片' },
  { key: 'video', label: '视频' },
  { key: 'audio', label: '音频' },
  { key: 'doc', label: '文档' },
  { key: 'archive', label: '压缩包' },
];

export const SORT_LABELS: Record<SortKey, string> = { name: '名称', modified: '时间', size: '大小' };
export const SORT_KEYS: SortKey[] = ['name', 'modified', 'size'];

interface BrowseToolbarProps {
  filter: FilterKey;
  sort: SortKey;
  order: SortOrder;
  view: ViewMode;
  infoOpen: boolean;
  canUpload: boolean;
  canManage: boolean;
  onFilterChange: (next: FilterKey) => void;
  onSortChange: (key: SortKey) => void;
  onToggleOrder: () => void;
  onViewChange: (view: ViewMode) => void;
  onToggleInfo: () => void;
  onRefresh: () => void;
  onOpenMobileOptions: () => void;
  onUploadFiles: () => void;
  onUploadFolder: () => void;
  onOpenMkdir: () => void;
}

/** Directory filter chips, sort menu, view switcher, and mobile '+ 新建' action. */
export default function BrowseToolbar({
  filter,
  sort,
  order,
  view,
  infoOpen,
  canUpload,
  canManage,
  onFilterChange,
  onSortChange,
  onToggleOrder,
  onViewChange,
  onToggleInfo,
  onRefresh,
  onOpenMobileOptions,
  onUploadFiles,
  onUploadFolder,
  onOpenMkdir,
}: BrowseToolbarProps) {
  const [sortAnchor, setSortAnchor] = useState<HTMLElement | null>(null);
  const [mobileNewAnchor, setMobileNewAnchor] = useState<HTMLElement | null>(null);

  return (
    <>
      <Box
        sx={{
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'center',
          gap: 1,
          mb: 2,
        }}
      >
        <Box
          className="md-hscroll"
          role="group"
          aria-label="按类型筛选"
          sx={{ display: { xs: 'none', md: 'flex' }, gap: 0.75, flexWrap: 'wrap', flex: '1 1 280px', py: 0.25 }}
        >
          {BROWSE_FILTERS.map((item) => {
            const active = filter === item.key;
            return (
              <Box
                key={item.key}
                component="button"
                type="button"
                onClick={() => onFilterChange(item.key)}
                aria-pressed={active}
                sx={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 0.5,
                  height: 34,
                  px: 1.75,
                  flexShrink: 0,
                  border: '1px solid',
                  borderColor: active ? 'transparent' : 'var(--md-sys-color-outline-variant)',
                  borderRadius: 999,
                  bgcolor: active ? 'var(--md-sys-color-secondary-container)' : 'transparent',
                  color: active ? 'var(--md-sys-color-on-secondary-container)' : 'var(--md-sys-color-on-surface-variant)',
                  font: 'inherit',
                  fontSize: '0.8125rem',
                  fontWeight: active ? 600 : 500,
                  whiteSpace: 'nowrap',
                  cursor: 'pointer',
                  [motionAllowed]: { transition: 'background-color 150ms ease, color 150ms ease, border-color 150ms ease' },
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
                {active && <CheckRoundedIcon sx={{ fontSize: 16 }} />}
                {item.label}
              </Box>
            );
          })}
        </Box>

        <Box sx={{ display: { xs: 'flex', md: 'none' }, flex: '1 1 130px', alignItems: 'center', gap: 1, flexWrap: 'wrap' }}>
          {(canUpload || canManage) && (
            <Button
              size="small"
              variant="contained"
              startIcon={<AddRoundedIcon />}
              onClick={(event) => setMobileNewAnchor(event.currentTarget)}
              sx={{
                bgcolor: 'var(--md-sys-color-primary-container)',
                color: 'var(--md-sys-color-on-primary-container)',
                '&:hover': {
                  bgcolor: 'color-mix(in srgb, var(--md-sys-color-on-primary-container) 8%, var(--md-sys-color-primary-container))',
                },
                '&:focus-visible': { outline: '2px solid var(--md-sys-color-primary)', outlineOffset: 2 },
              }}
            >
              新建
            </Button>
          )}
          <Button size="small" variant="outlined" startIcon={<TuneRoundedIcon />} aria-haspopup="dialog" onClick={onOpenMobileOptions}>
            {BROWSE_FILTERS.find(({ key }) => key === filter)?.label} / {SORT_LABELS[sort]}
          </Button>
        </Box>

        <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75, flexShrink: 0, ml: 'auto' }}>
          <Box
            component="button"
            type="button"
            onClick={(event) => setSortAnchor(event.currentTarget)}
            aria-label={`排序：${SORT_LABELS[sort]}，${order === 'asc' ? '升序' : '降序'}`}
            sx={{
              display: { xs: 'none', md: 'inline-flex' },
              alignItems: 'center',
              gap: 0.5,
              height: 36,
              px: 1.75,
              border: '1px solid var(--md-sys-color-outline-variant)',
              borderRadius: 999,
              bgcolor: 'var(--md-sys-color-surface-container)',
              color: 'var(--md-sys-color-on-surface)',
              font: 'inherit',
              fontSize: '0.8125rem',
              fontWeight: 500,
              cursor: 'pointer',
              flexShrink: 0,
              [motionAllowed]: { transition: 'background-color 150ms ease' },
              '&:hover': { bgcolor: 'var(--md-sys-color-surface-container-high)' },
              '&:focus-visible': { outline: '2px solid var(--md-sys-color-primary)', outlineOffset: 2 },
            }}
          >
            {SORT_LABELS[sort]}
            {order === 'asc' ? <ArrowUpwardRoundedIcon sx={{ fontSize: 16 }} /> : <ArrowDownwardRoundedIcon sx={{ fontSize: 16 }} />}
          </Box>

          <Box sx={{ display: 'inline-flex', flexShrink: 0 }} role="group" aria-label="视图切换">
            <Box
              component="button"
              type="button"
              onClick={() => onViewChange('list')}
              aria-label="列表视图"
              aria-pressed={view === 'list'}
              sx={{
                width: 44,
                height: 36,
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 0.35,
                border: '1px solid var(--md-sys-color-outline-variant)',
                borderRight: 0,
                cursor: 'pointer',
                borderRadius: '999px 0 0 999px',
                bgcolor: view === 'list' ? 'var(--md-sys-color-secondary-container)' : 'transparent',
                color: view === 'list' ? 'var(--md-sys-color-on-secondary-container)' : 'var(--md-sys-color-on-surface-variant)',
                [motionAllowed]: { transition: 'background-color 150ms ease, color 150ms ease' },
                '&:hover': {
                  bgcolor:
                    view === 'list'
                      ? 'color-mix(in srgb, var(--md-sys-color-on-secondary-container) 8%, var(--md-sys-color-secondary-container))'
                      : 'var(--md-sys-color-surface-container-high)',
                },
                '&:focus-visible': { outline: '2px solid var(--md-sys-color-primary)', outlineOffset: 2 },
              }}
            >
              {view === 'list' && <CheckRoundedIcon sx={{ fontSize: 15 }} />}
              <ViewListRoundedIcon sx={{ fontSize: 18 }} />
            </Box>
            <Box
              component="button"
              type="button"
              onClick={() => onViewChange('grid')}
              aria-label="网格视图"
              aria-pressed={view === 'grid'}
              sx={{
                width: 44,
                height: 36,
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 0.35,
                border: '1px solid var(--md-sys-color-outline-variant)',
                cursor: 'pointer',
                borderRadius: '0 999px 999px 0',
                bgcolor: view === 'grid' ? 'var(--md-sys-color-secondary-container)' : 'transparent',
                color: view === 'grid' ? 'var(--md-sys-color-on-secondary-container)' : 'var(--md-sys-color-on-surface-variant)',
                [motionAllowed]: { transition: 'background-color 150ms ease, color 150ms ease' },
                '&:hover': {
                  bgcolor:
                    view === 'grid'
                      ? 'color-mix(in srgb, var(--md-sys-color-on-secondary-container) 8%, var(--md-sys-color-secondary-container))'
                      : 'var(--md-sys-color-surface-container-high)',
                },
                '&:focus-visible': { outline: '2px solid var(--md-sys-color-primary)', outlineOffset: 2 },
              }}
            >
              {view === 'grid' && <CheckRoundedIcon sx={{ fontSize: 15 }} />}
              <GridViewRoundedIcon sx={{ fontSize: 18 }} />
            </Box>
          </Box>

          <Tooltip title="刷新">
            <IconButton onClick={onRefresh} aria-label="刷新" size="small">
              <RefreshRoundedIcon sx={{ fontSize: 20 }} />
            </IconButton>
          </Tooltip>

          <Tooltip title={infoOpen ? '隐藏详情' : '显示详情'}>
            <IconButton
              onClick={onToggleInfo}
              aria-label="详情"
              aria-pressed={infoOpen}
              size="small"
              sx={{
                display: { xs: 'none', md: 'inline-flex' },
                bgcolor: infoOpen ? 'var(--md-sys-color-secondary-container)' : 'transparent',
                color: infoOpen ? 'var(--md-sys-color-on-secondary-container)' : 'inherit',
              }}
            >
              <InfoOutlinedIcon sx={{ fontSize: 20 }} />
            </IconButton>
          </Tooltip>
        </Box>
      </Box>

      <Menu
        anchorEl={sortAnchor}
        open={Boolean(sortAnchor)}
        onClose={() => setSortAnchor(null)}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }}
        transformOrigin={{ vertical: 'top', horizontal: 'right' }}
        slotProps={{ list: { 'aria-label': '排序方式' } }}
      >
        {SORT_KEYS.map((key) => (
          <MenuItem
            key={key}
            selected={sort === key}
            onClick={() => {
              onSortChange(key);
              setSortAnchor(null);
            }}
          >
            <Box sx={{ flex: 1 }}>{SORT_LABELS[key]}</Box>
            {sort === key &&
              (order === 'asc' ? <ArrowUpwardRoundedIcon fontSize="small" /> : <ArrowDownwardRoundedIcon fontSize="small" />)}
            {sort !== key && <CheckRoundedIcon fontSize="small" sx={{ opacity: 0 }} />}
          </MenuItem>
        ))}
        <Divider sx={{ my: 0.5 }} />
        <MenuItem
          onClick={() => {
            onToggleOrder();
            setSortAnchor(null);
          }}
        >
          <Box sx={{ flex: 1 }}>{order === 'asc' ? '改为降序' : '改为升序'}</Box>
          {order === 'asc' ? <ArrowDownwardRoundedIcon fontSize="small" /> : <ArrowUpwardRoundedIcon fontSize="small" />}
        </MenuItem>
      </Menu>

      <Menu
        anchorEl={mobileNewAnchor}
        open={Boolean(mobileNewAnchor)}
        onClose={() => setMobileNewAnchor(null)}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'left' }}
        transformOrigin={{ vertical: 'top', horizontal: 'left' }}
      >
        {canUpload && (
          <MenuItem
            onClick={() => {
              setMobileNewAnchor(null);
              onUploadFiles();
            }}
          >
            <UploadFileOutlinedIcon fontSize="small" />
            上传文件
          </MenuItem>
        )}
        {canUpload && (
          <MenuItem
            onClick={() => {
              setMobileNewAnchor(null);
              onUploadFolder();
            }}
          >
            <DriveFolderUploadOutlinedIcon fontSize="small" />
            上传文件夹
          </MenuItem>
        )}
        {canManage && (
          <MenuItem
            onClick={() => {
              setMobileNewAnchor(null);
              onOpenMkdir();
            }}
          >
            <CreateNewFolderOutlinedIcon fontSize="small" />
            新建文件夹
          </MenuItem>
        )}
      </Menu>
    </>
  );
}
