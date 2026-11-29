import MoreVertRoundedIcon from '@mui/icons-material/MoreVertRounded';
import { Box, Checkbox, IconButton, Typography } from '@mui/material';
import { type KeyboardEvent, type MouseEvent, useState } from 'react';
import { useAccountScope } from '../account-scope';
import { mdRadius, motionAllowed } from '../theme';
import type { Entry, Space } from '../types';
import { fileExtension, fileKind, fileUrl, formatBytes, formatShortDate, joinPath } from '../util';
import EntryIcon from './EntryIcon';

export type ViewMode = 'grid' | 'list';

interface Props {
  entry: Entry;
  path: string;
  space: Space;
  view: ViewMode;
  selected: boolean;
  selectionMode: boolean;
  onOpen: () => void;
  onToggleSelect: () => void;
  onOpenMenu: (anchorEl: HTMLElement) => void;
  onContextMenu: (position: { top: number; left: number }) => void;
}

/** Grid card or list row for a folder/file entry with hover selection and right-click context support. */
export default function FileCard({
  entry,
  path,
  space,
  view,
  selected,
  selectionMode,
  onOpen,
  onToggleSelect,
  onOpenMenu,
  onContextMenu,
}: Props) {
  const accountId = useAccountScope();
  const [imageFailed, setImageFailed] = useState(false);
  const folder = entry.type === 'folder';
  const kind = folder ? 'folder' : fileKind(entry.name, entry.contentType);
  const showImage = !folder && kind === 'image' && !['heic', 'heif'].includes(fileExtension(entry.name)) && !imageFailed;
  const subtitle = folder ? '文件夹' : `${formatBytes(entry.size)}，${formatShortDate(entry.modified)}`;

  const handleOpen = (event?: MouseEvent) => {
    if (!event || event.detail <= 1) onOpen();
  };

  const handleKeyDown = (event: KeyboardEvent) => {
    if (event.target !== event.currentTarget) return;
    if (event.key === 'Enter') {
      event.preventDefault();
      handleOpen();
    } else if (event.key === ' ') {
      event.preventDefault();
      onToggleSelect();
    } else if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) {
      event.preventDefault();
      const rect = (event.currentTarget as HTMLElement).getBoundingClientRect();
      onContextMenu({ top: Math.round(rect.top + rect.height / 2), left: Math.round(rect.left + rect.width / 2) });
    }
  };

  const handleRightClick = (event: MouseEvent) => {
    event.preventDefault();
    event.stopPropagation();
    onContextMenu({ top: event.clientY, left: event.clientX });
  };

  const stop = (event: MouseEvent) => event.stopPropagation();

  const openMenu = (event: MouseEvent<HTMLElement>) => {
    event.stopPropagation();
    onOpenMenu(event.currentTarget);
  };

  const checkbox = (
    <Checkbox
      className="md-checkbox"
      size="small"
      checked={selected}
      onChange={onToggleSelect}
      onClick={stop}
      slotProps={{ input: { 'aria-label': `${selected ? '取消选择' : '选择'} ${entry.name}` } }}
      sx={{
        p: 0.5,
        flexShrink: 0,
        opacity: selected || selectionMode ? 1 : { xs: 1, md: 0 },
        [motionAllowed]: { transition: 'opacity 150ms ease' },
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
      <Box
        role="button"
        tabIndex={0}
        aria-label={`${folder ? '文件夹' : '文件'} ${entry.name}`}
        aria-pressed={selected}
        onClick={handleOpen}
        onKeyDown={handleKeyDown}
        onContextMenu={handleRightClick}
        sx={{
          ...commonSx,
          display: 'grid',
          gridTemplateColumns: { xs: '1fr auto', lg: '1fr 156px 104px 40px' },
          alignItems: 'center',
          gap: 1.5,
          pl: { xs: 0.5, md: 1 },
          pr: 0.5,
          py: 0.85,
          borderRadius: mdRadius.control,
          bgcolor: selected ? 'var(--md-sys-color-secondary-container)' : 'transparent',
          color: selected ? 'var(--md-sys-color-on-secondary-container)' : 'inherit',
          [motionAllowed]: { transition: 'background-color 150ms ease' },
          '&:hover': {
            bgcolor: selected
              ? 'color-mix(in srgb, var(--md-sys-color-on-secondary-container) 6%, var(--md-sys-color-secondary-container))'
              : 'var(--md-sys-color-surface-container-high)',
          },
        }}
      >
        <Box sx={{ display: 'flex', alignItems: 'center', gap: { xs: 1, md: 1.25 }, minWidth: 0 }}>
          {checkbox}
          <EntryIcon kind={kind} size={24} />
          <Box sx={{ minWidth: 0 }}>
            <Typography component="span" variant="body2" noWrap title={entry.name} sx={{ display: 'block', fontWeight: 500 }}>
              {entry.name}
            </Typography>
            <Typography
              component="span"
              variant="caption"
              noWrap
              className="md-tabular"
              sx={{ display: { xs: 'block', lg: 'none' }, opacity: 0.72 }}
            >
              {subtitle}
            </Typography>
          </Box>
        </Box>
        <Typography
          component="span"
          variant="body2"
          className="md-tabular"
          sx={{ display: { xs: 'none', lg: 'block' }, opacity: 0.72, fontSize: '0.8125rem' }}
          noWrap
        >
          {folder ? '—' : formatShortDate(entry.modified)}
        </Typography>
        <Typography
          component="span"
          variant="body2"
          className="md-tabular"
          sx={{ display: { xs: 'none', lg: 'block' }, opacity: 0.72, fontSize: '0.8125rem' }}
          noWrap
        >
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
    );
  }

  if (folder) {
    return (
      <Box
        role="button"
        tabIndex={0}
        aria-label={`文件夹 ${entry.name}`}
        aria-pressed={selected}
        onClick={handleOpen}
        onKeyDown={handleKeyDown}
        onContextMenu={handleRightClick}
        className="md-morph"
        sx={{
          ...commonSx,
          display: 'flex',
          alignItems: 'center',
          gap: { xs: 0.75, md: 1.25 },
          height: 54,
          pl: { xs: 0.75, md: 1 },
          pr: 0.75,
          borderRadius: '18px',
          border: '1px solid',
          borderColor: selected ? 'var(--md-sys-color-primary)' : 'var(--md-sys-color-outline-variant)',
          bgcolor: selected ? 'var(--md-sys-color-secondary-container)' : 'var(--md-sys-color-surface-container)',
          color: selected ? 'var(--md-sys-color-on-secondary-container)' : 'inherit',
          '&:hover': {
            bgcolor: selected
              ? 'color-mix(in srgb, var(--md-sys-color-on-secondary-container) 6%, var(--md-sys-color-secondary-container))'
              : 'var(--md-sys-color-surface-container-high)',
          },
        }}
      >
        {checkbox}
        <EntryIcon kind="folder" size={24} />
        <Typography component="span" variant="body2" noWrap title={entry.name} sx={{ flex: 1, minWidth: 0, fontWeight: 500 }}>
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
    );
  }

  return (
    <Box
      role="button"
      tabIndex={0}
      aria-label={`文件 ${entry.name}`}
      aria-pressed={selected}
      onClick={handleOpen}
      onKeyDown={handleKeyDown}
      onContextMenu={handleRightClick}
      className="md-morph"
      sx={{
        ...commonSx,
        minWidth: 0,
        borderRadius: '22px',
        border: '1px solid',
        borderColor: selected ? 'var(--md-sys-color-primary)' : 'var(--md-sys-color-outline-variant)',
        bgcolor: selected ? 'var(--md-sys-color-secondary-container)' : 'var(--md-sys-color-surface-container)',
        color: selected ? 'var(--md-sys-color-on-secondary-container)' : 'inherit',
        '&:hover': {
          bgcolor: selected
            ? 'color-mix(in srgb, var(--md-sys-color-on-secondary-container) 6%, var(--md-sys-color-secondary-container))'
            : 'var(--md-sys-color-surface-container-high)',
        },
      }}
    >
      <Box
        sx={{
          position: 'relative',
          height: { xs: 112, sm: 128 },
          m: 1,
          borderRadius: '16px',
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
          <EntryIcon kind={kind} size={52} />
        )}
        <Checkbox
          className="md-checkbox"
          size="small"
          checked={selected}
          onChange={onToggleSelect}
          onClick={stop}
          slotProps={{ input: { 'aria-label': `${selected ? '取消选择' : '选择'} ${entry.name}` } }}
          sx={{
            position: 'absolute',
            top: 6,
            left: 6,
            p: 0.4,
            borderRadius: '10px',
            bgcolor: 'var(--md-sys-color-surface)',
            opacity: selected || selectionMode ? 1 : { xs: 1, md: 0 },
            [motionAllowed]: { transition: 'opacity 150ms ease' },
            color: 'var(--md-sys-color-outline)',
            '&.Mui-checked': { color: 'var(--md-sys-color-primary)' },
          }}
        />
      </Box>
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5, pl: 1.5, pr: 0.75, pb: 1.25, pt: 0.25 }}>
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Typography component="span" variant="body2" noWrap title={entry.name} sx={{ display: 'block', fontWeight: 500 }}>
            {entry.name}
          </Typography>
          <Typography component="span" variant="caption" noWrap className="md-tabular" sx={{ display: 'block', opacity: 0.72 }}>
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
  );
}
