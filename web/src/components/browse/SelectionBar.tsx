import CloseRoundedIcon from '@mui/icons-material/CloseRounded';
import DeleteOutlineRoundedIcon from '@mui/icons-material/DeleteOutlineRounded';
import DownloadRoundedIcon from '@mui/icons-material/DownloadRounded';
import DriveFileMoveOutlinedIcon from '@mui/icons-material/DriveFileMoveOutlined';
import InfoOutlinedIcon from '@mui/icons-material/InfoOutlined';
import OpenInNewRoundedIcon from '@mui/icons-material/OpenInNewRounded';
import SelectAllRoundedIcon from '@mui/icons-material/SelectAllRounded';
import { Box, Button, Fade, IconButton, Tooltip, Typography } from '@mui/material';
import { mdFadeTransition, mdFloatingShadow, mdLayer, mdMobileNavOffset, mdRadius, mdSafeArea } from '../../theme';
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
  const hasSelection = selectedEntries.length > 0;
  const single = selectedEntries.length === 1 ? selectedEntries[0] : null;
  const selectAllLabel = allSelected ? '取消全选' : '全选本页';
  const openLabel = single?.type === 'folder' ? '打开' : '预览';

  return (
    <Fade {...mdFadeTransition} in={hasSelection} unmountOnExit>
      <Box
        role="toolbar"
        aria-label="已选项目操作"
        className={sticky ? 'md-touch-selection' : undefined}
        aria-hidden={!hasSelection}
        inert={!hasSelection}
        sx={{
          pointerEvents: hasSelection ? 'auto' : 'none',
          position: sticky ? 'fixed' : 'static',
          ...(sticky && {
            left: { xs: `calc(12px + ${mdSafeArea.left})`, sm: 24 },
            right: { xs: `calc(12px + ${mdSafeArea.right})`, sm: 24 },
            bottom: { xs: mdMobileNavOffset, md: 24 },
            mx: 'auto',
            maxWidth: 720,
          }),
          top: sticky ? undefined : { xs: `calc(70px + ${mdSafeArea.top})`, md: `calc(76px + ${mdSafeArea.top})` },
          zIndex: mdLayer.selectionBar,
          display: 'flex',
          flexDirection: sticky ? { xs: 'column', sm: 'row' } : 'row',
          alignItems: 'center',
          gap: { xs: 0, sm: 0.5 },
          minHeight: 48,
          px: { xs: 0.75, sm: 1.5 },
          py: { xs: 0.5, sm: 0.5 },
          mb: sticky ? 0 : 2,
          borderRadius: { xs: mdRadius.control, sm: mdRadius.pill },
          bgcolor: 'var(--md-sys-color-secondary-container)',
          color: 'var(--md-sys-color-on-secondary-container)',
          boxShadow: sticky ? mdFloatingShadow : 'none',
        }}
      >
        <Box
          sx={{
            display: 'flex',
            alignItems: 'center',
            gap: 0.5,
            width: sticky ? { xs: '100%', sm: 'auto' } : 'auto',
            minWidth: 0,
          }}
        >
          <Tooltip title="取消选择">
            <IconButton onClick={onClear} aria-label="取消选择" size="small" sx={{ color: 'inherit', width: 44, height: 44 }}>
              <CloseRoundedIcon fontSize="small" />
            </IconButton>
          </Tooltip>

          <Typography role="status" aria-live="polite" className="md-tabular" variant="subtitle2" sx={{ px: 0.5, whiteSpace: 'nowrap' }}>
            {selectedEntries.length} 项已选
          </Typography>

          <Button
            size="small"
            startIcon={<SelectAllRoundedIcon fontSize="small" />}
            onClick={onToggleSelectAll}
            sx={{ color: 'inherit', ml: sticky ? 'auto' : 0.5, minHeight: 44, whiteSpace: 'nowrap' }}
          >
            {selectAllLabel}
          </Button>
        </Box>

        <Box
          sx={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-around',
            width: sticky ? { xs: '100%', sm: 'auto' } : 'auto',
            flex: sticky ? { sm: 1 } : undefined,
            '& .MuiIconButton-root': { width: 44, height: 44 },
          }}
        >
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
              <IconButton aria-label="删除所选" onClick={onDelete} size="small" sx={{ color: 'var(--md-sys-color-error)' }}>
                <DeleteOutlineRoundedIcon fontSize="small" />
              </IconButton>
            </Tooltip>
          )}
        </Box>
      </Box>
    </Fade>
  );
}
