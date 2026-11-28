import { useState, type KeyboardEvent, type MouseEvent } from 'react';
import { Box, Checkbox, IconButton, Menu, MenuItem, Typography } from '@mui/material';
import MoreVertRoundedIcon from '@mui/icons-material/MoreVertRounded';
import DownloadRoundedIcon from '@mui/icons-material/DownloadRounded';
import InfoOutlinedIcon from '@mui/icons-material/InfoOutlined';
import OpenInNewRoundedIcon from '@mui/icons-material/OpenInNewRounded';
import CheckCircleOutlineRoundedIcon from '@mui/icons-material/CheckCircleOutlineRounded';
import DeleteOutlineRoundedIcon from '@mui/icons-material/DeleteOutlineRounded';
import ShareOutlinedIcon from '@mui/icons-material/ShareOutlined';
import PublishRoundedIcon from '@mui/icons-material/PublishRounded';
import EntryIcon from './EntryIcon';
import { useAccountScope } from '../account-scope';
import { fileExtension, fileKind, fileUrl, formatBytes, formatShortDate, joinPath } from '../util';
import type { Entry, Space } from '../types';

export type ViewMode = 'grid' | 'list';

interface Props {
  entry: Entry;
  path: string;
  space: Space;
  view: ViewMode;
  admin: boolean;
  selected: boolean;
  selectionMode: boolean;
  onOpen: () => void;
  onToggleSelect: () => void;
  onInfo: () => void;
  onDelete: () => void;
  onDownload: () => void;
  onShare?: () => void;
  onPublish?: () => void;
  onMove?: () => void;
}

const cardHover = {
  bgcolor: 'var(--md-sys-color-surface-container-high)',
};

export default function FileCard({
  entry,
  path,
  space,
  view,
  admin,
  selected,
  selectionMode,
  onOpen,
  onToggleSelect,
  onInfo,
  onDelete,
  onDownload,
  onShare,
  onPublish,
  onMove,
}: Props) {
  const accountId = useAccountScope();
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const [imageFailed, setImageFailed] = useState(false);
  const folder = entry.type === 'folder';
  const kind = folder ? 'folder' : fileKind(entry.name, entry.contentType);
  const showImage = !folder && kind === 'image' && !['heic', 'heif'].includes(fileExtension(entry.name)) && !imageFailed;
  const subtitle = folder ? '文件夹' : `${formatBytes(entry.size)} · ${formatShortDate(entry.modified)}`;

  const handleOpen = (event?: MouseEvent) => {
    if (!event || event.detail <= 1) onOpen();
  };

  const handleKeyDown = (event: KeyboardEvent) => {
    // Let nested controls (checkbox/menu) handle their own keyboard activation.
    if (event.target !== event.currentTarget) return;
    if (event.key === 'Enter') {
      event.preventDefault();
      handleOpen();
    } else if (event.key === ' ') {
      event.preventDefault();
      onToggleSelect();
    }
  };

  const stop = (event: MouseEvent) => event.stopPropagation();

  const openMenu = (event: MouseEvent<HTMLElement>) => {
    event.stopPropagation();
    setAnchor(event.currentTarget);
  };

  const closeMenu = () => setAnchor(null);

  const menu = (
    <Menu
      anchorEl={anchor}
      open={Boolean(anchor)}
      onClose={closeMenu}
      anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }}
      transformOrigin={{ vertical: 'top', horizontal: 'right' }}
      onClick={stop}
      MenuListProps={{ 'aria-label': `${entry.name} 操作` }}
    >
      <MenuItem
        onClick={() => {
          closeMenu();
          handleOpen();
        }}
      >
        <OpenInNewRoundedIcon fontSize="small" />
        {folder ? '打开' : '预览'}
      </MenuItem>
      {!folder && (
        <MenuItem
          onClick={() => {
            closeMenu();
            onDownload();
          }}
        >
          <DownloadRoundedIcon fontSize="small" />
          下载
        </MenuItem>
      )}
      {onShare && <MenuItem onClick={() => { closeMenu(); onShare(); }}><ShareOutlinedIcon fontSize="small" />分享文件</MenuItem>}
      {onPublish && <MenuItem onClick={() => { closeMenu(); onPublish(); }}><PublishRoundedIcon fontSize="small" />发布到公开区</MenuItem>}
      {onMove && <MenuItem onClick={() => { closeMenu(); onMove(); }}>移动或重命名</MenuItem>}
      <MenuItem
        onClick={() => {
          closeMenu();
          onToggleSelect();
        }}
      >
        <CheckCircleOutlineRoundedIcon fontSize="small" />
        {selected ? '取消选择' : '选择'}
      </MenuItem>
      <MenuItem
        onClick={() => {
          closeMenu();
          onInfo();
        }}
      >
        <InfoOutlinedIcon fontSize="small" />
        详情
      </MenuItem>
      {admin && (
        <MenuItem
          onClick={() => {
            closeMenu();
            onDelete();
          }}
          sx={{ color: 'error.main' }}
        >
          <DeleteOutlineRoundedIcon fontSize="small" sx={{ color: 'inherit' }} />
          删除
        </MenuItem>
      )}
    </Menu>
  );

  const checkbox = (
    <Checkbox
      className="md-checkbox"
      size="small"
      checked={selected}
      onChange={onToggleSelect}
      onClick={stop}
      inputProps={{ 'aria-label': `${selected ? '取消选择' : '选择'} ${entry.name}` }}
      sx={{
        p: 0.5,
        flexShrink: 0,
        opacity: selected || selectionMode ? 1 : { xs: 1, md: 0 },
        transition: 'opacity 150ms ease',
        color: 'var(--md-sys-color-outline)',
        '&.Mui-checked': { color: 'var(--md-sys-color-primary)' },
      }}
    />
  );

  const commonSx = {
    cursor: 'pointer',
    outline: 'none',
    '&:focus-visible': {
      outline: '2px solid var(--md-sys-color-primary)',
      outlineOffset: 2,
    },
    '&:hover .md-checkbox, &:focus-within .md-checkbox': { opacity: 1 },
  } as const;

  if (view === 'list') {
    return (
      <>
        <Box
          role="button"
          tabIndex={0}
          aria-label={`${folder ? '文件夹' : '文件'} ${entry.name}`}
          aria-pressed={selected}
          onClick={handleOpen}
          onKeyDown={handleKeyDown}
          sx={{
            ...commonSx,
            display: 'grid',
            gridTemplateColumns: { xs: '1fr auto', lg: '1fr 150px 100px 40px' },
            alignItems: 'center',
            gap: 2,
            pl: { xs: 0.5, md: 1 },
            pr: 0.5,
            py: 1,
            borderRadius: '16px',
            bgcolor: selected ? 'var(--md-sys-color-secondary-container)' : 'transparent',
            color: selected ? 'var(--md-sys-color-on-secondary-container)' : 'inherit',
            transition: 'background-color 150ms ease',
            '&:hover': {
              bgcolor: selected
                ? 'color-mix(in srgb, var(--md-sys-color-on-secondary-container) 6%, var(--md-sys-color-secondary-container))'
                : 'var(--md-sys-color-surface-container-high)',
            },
          }}
        >
          <Box sx={{ display: 'flex', alignItems: 'center', gap: { xs: 1, md: 1.5 }, minWidth: 0 }}>
            {checkbox}
            <EntryIcon kind={kind} size={26} />
            <Box sx={{ minWidth: 0 }}>
              <Typography component="span" variant="body2" noWrap title={entry.name} sx={{ display: 'block', fontWeight: 500 }}>
                {entry.name}
              </Typography>
              <Typography
                component="span"
                variant="caption"
                noWrap
                sx={{ display: { xs: 'block', lg: 'none' }, opacity: 0.7 }}
              >
                {subtitle}
              </Typography>
            </Box>
          </Box>
          <Typography component="span" variant="body2" sx={{ display: { xs: 'none', lg: 'block' }, opacity: 0.7 }} noWrap>
            {folder ? '—' : formatShortDate(entry.modified)}
          </Typography>
          <Typography component="span" variant="body2" sx={{ display: { xs: 'none', lg: 'block' }, opacity: 0.7 }} noWrap>
            {folder ? '—' : formatBytes(entry.size)}
          </Typography>
          <IconButton
            size="small"
            aria-label={`${entry.name} 更多操作`}
            onClick={openMenu}
            sx={{ color: 'inherit', opacity: 0.75, '&:hover': { opacity: 1 } }}
          >
            <MoreVertRoundedIcon fontSize="small" />
          </IconButton>
        </Box>
        {menu}
      </>
    );
  }

  if (folder) {
    return (
      <>
        <Box
          role="button"
          tabIndex={0}
          aria-label={`文件夹 ${entry.name}`}
          aria-pressed={selected}
          onClick={handleOpen}
          onKeyDown={handleKeyDown}
          className="md-morph"
          sx={{
            ...commonSx,
            display: 'flex',
            alignItems: 'center',
            gap: { xs: 1, md: 1.5 },
            height: 56,
            pl: { xs: 0.5, md: 1 },
            pr: 0.5,
            borderRadius: 999,
            bgcolor: selected ? 'var(--md-sys-color-secondary-container)' : 'var(--md-sys-color-surface-container)',
            color: selected ? 'var(--md-sys-color-on-secondary-container)' : 'inherit',
            '&:hover': {
              bgcolor: selected
                ? 'color-mix(in srgb, var(--md-sys-color-on-secondary-container) 6%, var(--md-sys-color-secondary-container))'
                : cardHover.bgcolor,
            },
          }}
        >
          {checkbox}
          <EntryIcon kind="folder" size={26} />
          <Typography
            component="span"
            variant="body2"
            noWrap
            title={entry.name}
            sx={{ flex: 1, minWidth: 0, fontWeight: 500 }}
          >
            {entry.name}
          </Typography>
          <IconButton
            size="small"
            aria-label={`${entry.name} 更多操作`}
            onClick={openMenu}
            sx={{ color: 'inherit', opacity: 0.75, '&:hover': { opacity: 1 } }}
          >
            <MoreVertRoundedIcon fontSize="small" />
          </IconButton>
        </Box>
        {menu}
      </>
    );
  }

  return (
    <>
      <Box
        role="button"
        tabIndex={0}
        aria-label={`文件 ${entry.name}`}
        aria-pressed={selected}
        onClick={handleOpen}
        onKeyDown={handleKeyDown}
        className="md-morph"
        sx={{
          ...commonSx,
          minWidth: 0,
          borderRadius: { xs: '24px', md: '28px' },
          bgcolor: selected ? 'var(--md-sys-color-secondary-container)' : 'var(--md-sys-color-surface-container)',
          color: selected ? 'var(--md-sys-color-on-secondary-container)' : 'inherit',
          '&:hover': {
            bgcolor: selected
              ? 'color-mix(in srgb, var(--md-sys-color-on-secondary-container) 6%, var(--md-sys-color-secondary-container))'
              : cardHover.bgcolor,
          },
        }}
      >
        <Box
          sx={{
            position: 'relative',
            height: { xs: 112, sm: 128 },
            m: 1,
            borderRadius: { xs: '18px', md: '22px' },
            bgcolor: 'var(--md-sys-color-surface-container-high)',
            display: 'grid',
            placeItems: 'center',
            overflow: 'hidden',
          }}
        >
          {showImage ? (
            <Box
              component="img"
              src={fileUrl(joinPath(path, entry.name), true, space, accountId)}
              alt=""
              loading="lazy"
              decoding="async"
              onError={() => setImageFailed(true)}
              sx={{ width: '100%', height: '100%', objectFit: 'cover' }}
            />
          ) : (
            <EntryIcon kind={kind} size={56} />
          )}
          <Checkbox
            className="md-checkbox"
            size="small"
            checked={selected}
            onChange={onToggleSelect}
            onClick={stop}
            inputProps={{ 'aria-label': `${selected ? '取消选择' : '选择'} ${entry.name}` }}
            sx={{
              position: 'absolute',
              top: 4,
              left: 4,
              p: 0.5,
              borderRadius: '8px',
              bgcolor: 'var(--md-sys-color-surface)',
              opacity: selected || selectionMode ? 1 : { xs: 1, md: 0 },
              transition: 'opacity 150ms ease',
              color: 'var(--md-sys-color-outline)',
              '&.Mui-checked': { color: 'var(--md-sys-color-primary)' },
            }}
          />
        </Box>
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5, pl: 1.5, pr: 0.5, pb: 1, pt: 0.25 }}>
          <Box sx={{ flex: 1, minWidth: 0 }}>
            <Typography component="span" variant="body2" noWrap title={entry.name} sx={{ display: 'block', fontWeight: 500 }}>
              {entry.name}
            </Typography>
            <Typography component="span" variant="caption" noWrap sx={{ display: 'block', opacity: 0.7 }}>
              {subtitle}
            </Typography>
          </Box>
          <IconButton
            size="small"
            aria-label={`${entry.name} 更多操作`}
            onClick={openMenu}
            sx={{ color: 'inherit', opacity: 0.75, '&:hover': { opacity: 1 } }}
          >
            <MoreVertRoundedIcon fontSize="small" />
          </IconButton>
        </Box>
      </Box>
      {menu}
    </>
  );
}
