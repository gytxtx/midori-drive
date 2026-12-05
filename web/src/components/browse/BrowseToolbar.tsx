import AddRoundedIcon from '@mui/icons-material/AddRounded';
import CheckRoundedIcon from '@mui/icons-material/CheckRounded';
import CreateNewFolderOutlinedIcon from '@mui/icons-material/CreateNewFolderOutlined';
import DriveFolderUploadOutlinedIcon from '@mui/icons-material/DriveFolderUploadOutlined';
import GridViewRoundedIcon from '@mui/icons-material/GridViewRounded';
import InfoOutlinedIcon from '@mui/icons-material/InfoOutlined';
import MouseOutlinedIcon from '@mui/icons-material/MouseOutlined';
import RefreshRoundedIcon from '@mui/icons-material/RefreshRounded';
import TuneRoundedIcon from '@mui/icons-material/TuneRounded';
import UploadFileOutlinedIcon from '@mui/icons-material/UploadFileOutlined';
import ViewListRoundedIcon from '@mui/icons-material/ViewListRounded';
import { Box, Button, IconButton, Menu, MenuItem, ToggleButton, ToggleButtonGroup, Tooltip } from '@mui/material';
import { useState } from 'react';
import type { FilterKey, SortKey, SortOrder } from '../../../../shared/browse';
import { mdRadius, mdSurface } from '../../theme';
import type { FolderOpenMode } from '../../types';
import type { ViewMode } from '../FileCard';
import BrowseSortMenu, { SORT_LABELS } from './BrowseSortMenu';

export const BROWSE_FILTERS: { key: FilterKey; label: string }[] = [
  { key: 'all', label: '全部' },
  { key: 'folder', label: '文件夹' },
  { key: 'image', label: '图片' },
  { key: 'video', label: '视频' },
  { key: 'audio', label: '音频' },
  { key: 'doc', label: '文档' },
  { key: 'archive', label: '压缩包' },
];

const folderOpenModes: { value: FolderOpenMode; label: string }[] = [
  { value: 'double-click', label: '双击打开' },
  { value: 'single-click', label: '单击打开' },
];

interface BrowseToolbarProps {
  filter: FilterKey;
  sort: SortKey;
  order: SortOrder;
  showSort: boolean;
  view: ViewMode;
  folderOpenMode: FolderOpenMode;
  infoOpen: boolean;
  canUpload: boolean;
  canManage: boolean;
  onFilterChange: (next: FilterKey) => void;
  onSortChange: (key: SortKey) => void;
  onOrderChange: (order: SortOrder) => void;
  onViewChange: (view: ViewMode) => void;
  onFolderOpenModeChange: (mode: FolderOpenMode) => void;
  onToggleInfo: () => void;
  onRefresh: () => void;
  onOpenMobileOptions: () => void;
  onUploadFiles: () => void;
  onUploadFolder: () => void;
  onOpenMkdir: () => void;
}

/** Directory filters and browsing controls. */
export default function BrowseToolbar({
  filter,
  sort,
  order,
  showSort,
  view,
  folderOpenMode,
  infoOpen,
  canUpload,
  canManage,
  onFilterChange,
  onSortChange,
  onOrderChange,
  onViewChange,
  onFolderOpenModeChange,
  onToggleInfo,
  onRefresh,
  onOpenMobileOptions,
  onUploadFiles,
  onUploadFolder,
  onOpenMkdir,
}: BrowseToolbarProps) {
  const [folderOpenModeAnchor, setFolderOpenModeAnchor] = useState<HTMLElement | null>(null);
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
        <ToggleButtonGroup
          className="md-hscroll"
          exclusive
          value={filter}
          onChange={(_event, next: FilterKey | null) => {
            if (next) onFilterChange(next);
          }}
          aria-label="按类型筛选"
          sx={{
            display: { xs: 'none', md: 'flex' },
            gap: 1,
            flexWrap: 'wrap',
            flex: '1 1 280px',
            '&& .MuiToggleButtonGroup-grouped': {
              m: 0,
              border: '1px solid transparent',
              borderRadius: mdRadius.badge,
              minHeight: 32,
              px: 1.5,
              py: 0.5,
              typography: 'button',
              whiteSpace: 'nowrap',
              '@media (pointer: coarse)': { minHeight: 44 },
              '&:not(.Mui-selected)': {
                borderColor: 'var(--md-sys-color-outline)',
                bgcolor: 'transparent',
                '&:hover': { bgcolor: mdSurface.card },
              },
            },
          }}
        >
          {BROWSE_FILTERS.map((item) => {
            const active = filter === item.key;
            return (
              <ToggleButton key={item.key} value={item.key}>
                {active && <CheckRoundedIcon fontSize="small" />}
                {item.label}
              </ToggleButton>
            );
          })}
        </ToggleButtonGroup>

        <Box
          sx={{
            display: { xs: 'flex', md: 'none' },
            flex: '1 1 100%',
            minWidth: 0,
            alignItems: 'center',
            gap: 1,
            '& > .MuiButton-root': { flex: 1, minWidth: 0, px: { xs: 1.5, sm: 2 } },
          }}
        >
          {(canUpload || canManage) && (
            <Button
              size="small"
              variant="contained"
              startIcon={<AddRoundedIcon />}
              aria-haspopup="menu"
              aria-expanded={Boolean(mobileNewAnchor)}
              onClick={(event) => setMobileNewAnchor(event.currentTarget)}
              sx={{
                bgcolor: 'var(--md-sys-color-primary-container)',
                color: 'var(--md-sys-color-on-primary-container)',
                '&:hover': {
                  bgcolor: 'color-mix(in srgb, var(--md-sys-color-on-primary-container) 8%, var(--md-sys-color-primary-container))',
                },
                '&:focus-visible': { outline: '2px solid var(--md-sys-color-primary)', outlineOffset: 2 },
                minHeight: 44,
                whiteSpace: 'nowrap',
              }}
            >
              新建
            </Button>
          )}
          <Button
            size="small"
            variant="tonal"
            startIcon={<TuneRoundedIcon />}
            aria-haspopup="dialog"
            onClick={onOpenMobileOptions}
            sx={{ minHeight: 44 }}
          >
            <Box component="span" sx={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {BROWSE_FILTERS.find(({ key }) => key === filter)?.label} / {SORT_LABELS[sort]}
            </Box>
          </Button>
        </Box>

        <Box
          sx={{
            display: 'flex',
            alignItems: 'center',
            gap: { xs: 0.5, sm: 0.75 },
            flexShrink: 0,
            ml: 'auto',
            width: { xs: '100%', md: 'auto' },
            justifyContent: { xs: 'flex-end', md: 'flex-start' },
          }}
        >
          {showSort && (
            <Box sx={{ display: { xs: 'none', md: 'block' } }}>
              <BrowseSortMenu sort={sort} order={order} onSortChange={onSortChange} onOrderChange={onOrderChange} />
            </Box>
          )}

          <ToggleButtonGroup
            exclusive
            value={view}
            onChange={(_event, next: ViewMode | null) => {
              if (next) onViewChange(next);
            }}
            aria-label="视图切换"
            sx={{
              display: 'inline-flex',
              flexShrink: 0,
              '& .MuiToggleButton-root': {
                width: 48,
                minWidth: 48,
                minHeight: { xs: 44, md: 36 },
                '@media (pointer: coarse)': { minHeight: 44 },
                px: 0,
                gap: 0.5,
              },
            }}
          >
            <ToggleButton value="list" aria-label="列表视图">
              {view === 'list' && <CheckRoundedIcon fontSize="inherit" />}
              <ViewListRoundedIcon fontSize="small" />
            </ToggleButton>
            <ToggleButton value="grid" aria-label="网格视图">
              {view === 'grid' && <CheckRoundedIcon fontSize="inherit" />}
              <GridViewRoundedIcon fontSize="small" />
            </ToggleButton>
          </ToggleButtonGroup>

          <Tooltip title="文件夹打开方式">
            <IconButton
              size="small"
              aria-label="文件夹打开方式"
              aria-haspopup="menu"
              aria-expanded={Boolean(folderOpenModeAnchor)}
              onClick={(event) => setFolderOpenModeAnchor(event.currentTarget)}
              sx={{ '@media (pointer: coarse)': { display: 'none' } }}
            >
              <MouseOutlinedIcon fontSize="small" />
            </IconButton>
          </Tooltip>

          <Tooltip title="刷新">
            <IconButton onClick={onRefresh} aria-label="刷新" size="small" sx={{ minHeight: { xs: 44, md: 36 } }}>
              <RefreshRoundedIcon fontSize="small" />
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
              <InfoOutlinedIcon fontSize="small" />
            </IconButton>
          </Tooltip>
        </Box>
      </Box>

      <Menu
        anchorEl={folderOpenModeAnchor}
        open={Boolean(folderOpenModeAnchor)}
        onClose={() => setFolderOpenModeAnchor(null)}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }}
        transformOrigin={{ vertical: 'top', horizontal: 'right' }}
        slotProps={{ list: { 'aria-label': '文件夹打开方式' } }}
      >
        {folderOpenModes.map(({ value, label }) => (
          <MenuItem
            key={value}
            role="menuitemradio"
            aria-checked={folderOpenMode === value}
            selected={folderOpenMode === value}
            onClick={() => {
              onFolderOpenModeChange(value);
              setFolderOpenModeAnchor(null);
            }}
          >
            <Box sx={{ flex: 1 }}>{label}</Box>
            {folderOpenMode === value && <CheckRoundedIcon fontSize="small" />}
          </MenuItem>
        ))}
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
