import CloseRoundedIcon from '@mui/icons-material/CloseRounded';
import DeleteOutlineRoundedIcon from '@mui/icons-material/DeleteOutlineRounded';
import DownloadRoundedIcon from '@mui/icons-material/DownloadRounded';
import DriveFileMoveOutlinedIcon from '@mui/icons-material/DriveFileMoveOutlined';
import InfoOutlinedIcon from '@mui/icons-material/InfoOutlined';
import OpenInNewRoundedIcon from '@mui/icons-material/OpenInNewRounded';
import SelectAllRoundedIcon from '@mui/icons-material/SelectAllRounded';
import { Box, Button, IconButton, Tooltip, Typography } from '@mui/material';
import { mdLayer } from '../../theme';
import type { Entry } from '../../types';

interface SelectionBarProps {
  selectedEntries: Entry[];
  allSelected: boolean;
  canMove: boolean;
  canDelete: boolean;
  sticky: boolean;
  onClear: () => void;
  onToggleSelectAll: () => void;
  onOpen: (entry: Entry) => void;
  onDownload: (entry: Entry) => void;
  onInfo: () => void;
  onMove: () => void;
  onDelete: () => void;
}

/** Directory selection actions shared by touch and mouse layouts. */
export default function SelectionBar({
  selectedEntries,
  allSelected,
  canMove,
  canDelete,
  sticky,
  onClear,
  onToggleSelectAll,
  onOpen,
  onDownload,
  onInfo,
  onMove,
  onDelete,
}: SelectionBarProps) {
  if (selectedEntries.length === 0) return null;
  const single = selectedEntries.length === 1 ? selectedEntries[0] : null;
  const selectAllLabel = allSelected ? '取消全选' : '全选本页';
  const openLabel = single?.type === 'folder' ? '打开' : '预览';

  return (
    <Box
      role="toolbar"
      aria-label="已选项目操作"
      className="md-fade-in"
      sx={{
        position: sticky ? 'sticky' : 'static',
        top: { xs: 70, md: 76 },
        zIndex: mdLayer.selectionBar,
        display: 'flex',
        alignItems: 'center',
        gap: 0.5,
        minHeight: 48,
        px: { xs: 0.75, sm: 1.5 },
        py: 0.5,
        mb: sticky ? 2 : 0,
        borderRadius: 999,
        bgcolor: 'var(--md-sys-color-secondary-container)',
        color: 'var(--md-sys-color-on-secondary-container)',
        boxShadow: '0 4px 16px rgba(0, 0, 0, 0.08)',
      }}
    >
      <Tooltip title="取消选择">
        <IconButton onClick={onClear} aria-label="取消选择" size="small" sx={{ color: 'inherit' }}>
          <CloseRoundedIcon fontSize="small" />
        </IconButton>
      </Tooltip>

      <Typography className="md-tabular" sx={{ fontSize: '0.875rem', fontWeight: 600, px: 0.5, whiteSpace: 'nowrap' }}>
        {selectedEntries.length} 项已选
      </Typography>

      <Button
        size="small"
        startIcon={<SelectAllRoundedIcon sx={{ fontSize: 16 }} />}
        onClick={onToggleSelectAll}
        sx={{ color: 'inherit', ml: 0.5, display: { xs: 'none', sm: 'inline-flex' } }}
      >
        {selectAllLabel}
      </Button>
      <Tooltip title={selectAllLabel}>
        <IconButton
          onClick={onToggleSelectAll}
          aria-label={selectAllLabel}
          size="small"
          sx={{ color: 'inherit', display: { sm: 'none' }, width: 44, height: 44 }}
        >
          <SelectAllRoundedIcon fontSize="small" />
        </IconButton>
      </Tooltip>

      <Box sx={{ flex: 1 }} />

      {single && (
        <Tooltip title={openLabel}>
          <IconButton onClick={() => onOpen(single)} aria-label={openLabel} size="small" sx={{ color: 'inherit' }}>
            <OpenInNewRoundedIcon fontSize="small" />
          </IconButton>
        </Tooltip>
      )}
      {single && single.type === 'file' && (
        <Tooltip title="下载">
          <IconButton onClick={() => onDownload(single)} aria-label="下载" size="small" sx={{ color: 'inherit' }}>
            <DownloadRoundedIcon fontSize="small" />
          </IconButton>
        </Tooltip>
      )}
      <Tooltip title="详情">
        <IconButton onClick={onInfo} aria-label="查看详情" size="small" sx={{ color: 'inherit' }}>
          <InfoOutlinedIcon fontSize="small" />
        </IconButton>
      </Tooltip>
      {canMove && (
        <Tooltip title="移动所选">
          <IconButton aria-label="移动所选" onClick={onMove} size="small" sx={{ color: 'inherit' }}>
            <DriveFileMoveOutlinedIcon fontSize="small" />
          </IconButton>
        </Tooltip>
      )}
      {canDelete && (
        <Tooltip title="删除">
          <IconButton onClick={onDelete} aria-label="删除所选" size="small" sx={{ color: 'var(--md-sys-color-error)' }}>
            <DeleteOutlineRoundedIcon fontSize="small" />
          </IconButton>
        </Tooltip>
      )}
    </Box>
  );
}
