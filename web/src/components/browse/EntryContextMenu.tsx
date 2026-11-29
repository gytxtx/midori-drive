import CheckCircleOutlineRoundedIcon from '@mui/icons-material/CheckCircleOutlineRounded';
import ContentCopyRoundedIcon from '@mui/icons-material/ContentCopyRounded';
import DeleteOutlineRoundedIcon from '@mui/icons-material/DeleteOutlineRounded';
import DownloadRoundedIcon from '@mui/icons-material/DownloadRounded';
import DriveFileMoveOutlinedIcon from '@mui/icons-material/DriveFileMoveOutlined';
import InfoOutlinedIcon from '@mui/icons-material/InfoOutlined';
import OpenInNewRoundedIcon from '@mui/icons-material/OpenInNewRounded';
import PublishRoundedIcon from '@mui/icons-material/PublishRounded';
import ShareOutlinedIcon from '@mui/icons-material/ShareOutlined';
import { Divider, ListItemIcon, Menu, MenuItem } from '@mui/material';
import type { Entry, FileEntry, Space } from '../../types';

export interface ContextMenuState {
  entry: Entry;
  anchorEl?: HTMLElement;
  position?: { top: number; left: number };
}

interface EntryContextMenuProps {
  state: ContextMenuState | null;
  space: Space;
  canDelete: boolean;
  canShare: boolean;
  canPublish: boolean;
  canMove: boolean;
  selected: boolean;
  onClose: () => void;
  onOpen: (entry: Entry) => void;
  onDownload: (entry: FileEntry) => void;
  onCopyLink: (entry: FileEntry) => void;
  onShare: (entry: FileEntry) => void;
  onPublish: (entry: FileEntry) => void;
  onMove: (entry: FileEntry) => void;
  onToggleSelect: (entry: Entry) => void;
  onInfo: (entry: Entry) => void;
  onDelete: (entry: Entry) => void;
}

/** Shared context menu triggered by right-clicking a card/row or clicking its more button. */
export default function EntryContextMenu({
  state,
  space,
  canDelete,
  canShare,
  canPublish,
  canMove,
  selected,
  onClose,
  onOpen,
  onDownload,
  onCopyLink,
  onShare,
  onPublish,
  onMove,
  onToggleSelect,
  onInfo,
  onDelete,
}: EntryContextMenuProps) {
  if (!state) return null;
  const { entry, anchorEl, position } = state;
  const folder = entry.type === 'folder';

  return (
    <Menu
      open
      onClose={onClose}
      anchorReference={position ? 'anchorPosition' : 'anchorEl'}
      anchorPosition={position}
      anchorEl={anchorEl}
      anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }}
      transformOrigin={{ vertical: 'top', horizontal: 'right' }}
      slotProps={{
        list: { 'aria-label': `${entry.name} 操作` },
        paper: { sx: { minWidth: 196 } },
      }}
    >
      <MenuItem
        onClick={() => {
          onClose();
          onOpen(entry);
        }}
      >
        <ListItemIcon sx={{ minWidth: 28 }}>
          <OpenInNewRoundedIcon fontSize="small" />
        </ListItemIcon>
        {folder ? '打开' : '预览'}
      </MenuItem>

      {!folder && (
        <MenuItem
          onClick={() => {
            onClose();
            onDownload(entry);
          }}
        >
          <ListItemIcon sx={{ minWidth: 28 }}>
            <DownloadRoundedIcon fontSize="small" />
          </ListItemIcon>
          下载
        </MenuItem>
      )}

      {!folder && space === 'public' && (
        <MenuItem
          onClick={() => {
            onClose();
            onCopyLink(entry);
          }}
        >
          <ListItemIcon sx={{ minWidth: 28 }}>
            <ContentCopyRoundedIcon fontSize="small" />
          </ListItemIcon>
          复制直链
        </MenuItem>
      )}

      {!folder && canShare && (
        <MenuItem
          onClick={() => {
            onClose();
            onShare(entry);
          }}
        >
          <ListItemIcon sx={{ minWidth: 28 }}>
            <ShareOutlinedIcon fontSize="small" />
          </ListItemIcon>
          分享文件
        </MenuItem>
      )}

      {!folder && canPublish && (
        <MenuItem
          onClick={() => {
            onClose();
            onPublish(entry);
          }}
        >
          <ListItemIcon sx={{ minWidth: 28 }}>
            <PublishRoundedIcon fontSize="small" />
          </ListItemIcon>
          发布到公开区
        </MenuItem>
      )}

      {!folder && canMove && (
        <MenuItem
          onClick={() => {
            onClose();
            onMove(entry);
          }}
        >
          <ListItemIcon sx={{ minWidth: 28 }}>
            <DriveFileMoveOutlinedIcon fontSize="small" />
          </ListItemIcon>
          移动或重命名
        </MenuItem>
      )}

      <Divider sx={{ my: 0.5 }} />

      <MenuItem
        onClick={() => {
          onClose();
          onToggleSelect(entry);
        }}
      >
        <ListItemIcon sx={{ minWidth: 28 }}>
          <CheckCircleOutlineRoundedIcon fontSize="small" />
        </ListItemIcon>
        {selected ? '取消选择' : '选择'}
      </MenuItem>

      <MenuItem
        onClick={() => {
          onClose();
          onInfo(entry);
        }}
      >
        <ListItemIcon sx={{ minWidth: 28 }}>
          <InfoOutlinedIcon fontSize="small" />
        </ListItemIcon>
        查看详情
      </MenuItem>

      {canDelete && (
        <MenuItem
          onClick={() => {
            onClose();
            onDelete(entry);
          }}
          sx={{ color: 'error.main' }}
        >
          <ListItemIcon sx={{ minWidth: 28, color: 'inherit' }}>
            <DeleteOutlineRoundedIcon fontSize="small" />
          </ListItemIcon>
          删除
        </MenuItem>
      )}
    </Menu>
  );
}
