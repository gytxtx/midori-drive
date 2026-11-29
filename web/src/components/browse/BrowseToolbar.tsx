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
import { Box, Button, Divider, IconButton, Menu, MenuItem, ToggleButton, ToggleButtonGroup, Tooltip } from '@mui/material';
import { useState } from 'react';
import type { FilterKey, SortKey, SortOrder } from '../../../../shared/browse';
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
        <ToggleButtonGroup
          className="md-hscroll"
          exclusive
          value={filter}
          onChange={(_event, next: FilterKey | null) => {
            if (next) onFilterChange(next);
          }}
          aria-label="按类型筛选"
          sx={{ display: { xs: 'none', md: 'flex' }, gap: 0.75, flexWrap: 'wrap', flex: '1 1 280px', py: 0.25 }}
        >
          {BROWSE_FILTERS.map((item) => {
            const active = filter === item.key;
            return (
              <ToggleButton
                key={item.key}
                value={item.key}
                sx={{
                  height: 34,
                  minHeight: 34,
                  px: 1.75,
                  flexShrink: 0,
                  borderColor: active ? 'transparent' : 'var(--md-sys-color-outline-variant)',
                  fontSize: '0.8125rem',
                  fontWeight: active ? 600 : 500,
                  whiteSpace: 'nowrap',
                }}
              >
                {active && <CheckRoundedIcon sx={{ fontSize: 16 }} />}
                {item.label}
              </ToggleButton>
            );
          })}
        </ToggleButtonGroup>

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
          <Button
            size="small"
            variant="outlined"
            onClick={(event) => setSortAnchor(event.currentTarget)}
            aria-label={`排序：${SORT_LABELS[sort]}，${order === 'asc' ? '升序' : '降序'}`}
            aria-haspopup="menu"
            aria-expanded={Boolean(sortAnchor)}
            endIcon={order === 'asc' ? <ArrowUpwardRoundedIcon /> : <ArrowDownwardRoundedIcon />}
            sx={{
              display: { xs: 'none', md: 'inline-flex' },
              height: 36,
              minHeight: 36,
              px: 1.75,
              bgcolor: 'var(--md-sys-color-surface-container)',
              color: 'var(--md-sys-color-on-surface)',
              fontSize: '0.8125rem',
              fontWeight: 500,
              flexShrink: 0,
              '& svg': { fontSize: 16 },
            }}
          >
            {SORT_LABELS[sort]}
          </Button>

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
                height: 36,
                minHeight: 36,
                px: 0,
                gap: 0.35,
                borderColor: 'var(--md-sys-color-outline-variant)',
              },
              '& .MuiToggleButton-root:first-of-type': { borderTopRightRadius: 0, borderBottomRightRadius: 0 },
              '& .MuiToggleButton-root:last-of-type': { borderTopLeftRadius: 0, borderBottomLeftRadius: 0 },
              '& .MuiToggleButton-root:not(:first-of-type)': { ml: -1 },
            }}
          >
            <ToggleButton value="list" aria-label="列表视图">
              {view === 'list' && <CheckRoundedIcon sx={{ fontSize: 15 }} />}
              <ViewListRoundedIcon sx={{ fontSize: 18 }} />
            </ToggleButton>
            <ToggleButton value="grid" aria-label="网格视图">
              {view === 'grid' && <CheckRoundedIcon sx={{ fontSize: 15 }} />}
              <GridViewRoundedIcon sx={{ fontSize: 18 }} />
            </ToggleButton>
          </ToggleButtonGroup>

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
