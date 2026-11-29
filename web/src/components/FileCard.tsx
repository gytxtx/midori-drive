import MoreVertRoundedIcon from '@mui/icons-material/MoreVert';
import { Box, ButtonBase, Card, Checkbox, IconButton, List, ListItem, ListItemButton, Typography } from '@mui/material';
import { type KeyboardEvent, type MouseEvent, type PointerEvent, useEffect, useRef, useState } from 'react';
import { useAccountScope } from '../account-scope';
import { mdRadius, mdSurface, motionAllowed } from '../theme';
import type { Entry, FolderOpenMode, Space } from '../types';
import { fileExtension, fileKind, fileUrl, formatBytes, formatShortDate, joinPath } from '../util';
import EntryIcon from './EntryIcon';

export type ViewMode = 'grid' | 'list';

interface Props {
  entry: Entry;
  path: string;
  space: Space;
  view: ViewMode;
  folderOpenMode: FolderOpenMode;
  selected: boolean;
  selectionMode: boolean;
  touchSelection?: boolean;
  onOpen: () => void;
  onSelect: () => void;
  onToggleSelect: () => void;
  onOpenMenu: (anchorEl: HTMLElement) => void;
  onContextMenu: (position: { top: number; left: number }) => void;
}

const openButtonSx = {
  minWidth: 0,
  textAlign: 'left',
  '&.Mui-focusVisible': {
    outline: '2px solid var(--md-sys-color-primary)',
    outlineOffset: -2,
    borderRadius: mdRadius.control,
  },
} as const;

const longPressMs = 500;
const longPressSlop = 10;

export default function FileCard({
  entry,
  path,
  space,
  view,
  folderOpenMode,
  selected,
  selectionMode,
  touchSelection = false,
  onOpen,
  onSelect,
  onToggleSelect,
  onOpenMenu,
  onContextMenu,
}: Props) {
  const accountId = useAccountScope();
  const [imageFailed, setImageFailed] = useState(false);
  const press = useRef<{ pointerId: number; x: number; y: number; timer: number } | null>(null);
  const lastPointerType = useRef('');
  const suppressClick = useRef(false);
  const folder = entry.type === 'folder';
  const fileTile = view === 'grid' && !folder;
  const folderTile = view === 'grid' && folder;
  const kind = folder ? 'folder' : fileKind(entry.name, entry.contentType);
  const showImage = !folder && kind === 'image' && !['heic', 'heif'].includes(fileExtension(entry.name)) && !imageFailed;
  const size = folder ? '—' : formatBytes(entry.size);
  const modified = folder ? '—' : formatShortDate(entry.modified);
  const subtitle = folder ? '文件夹' : `${size}，${modified}`;
  const openLabel = `${folder ? '打开文件夹' : '打开文件'} ${entry.name}`;
  const touchSelectionMode = touchSelection && selectionMode;

  useEffect(() => () => window.clearTimeout(press.current?.timer), []);

  const handleKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) {
      event.preventDefault();
      const rect = event.currentTarget.getBoundingClientRect();
      onContextMenu({ top: Math.round(rect.top + rect.height / 2), left: Math.round(rect.left + rect.width / 2) });
    }
  };

  const handleRightClick = (event: MouseEvent) => {
    event.preventDefault();
    const pointerType = 'pointerType' in event.nativeEvent ? event.nativeEvent.pointerType : undefined;
    if (press.current || pointerType === 'touch' || pointerType === 'pen') return;
    onContextMenu({ top: event.clientY, left: event.clientX });
  };

  const startPress = (event: PointerEvent<HTMLButtonElement>) => {
    if (!event.isPrimary || event.button !== 0) return;
    lastPointerType.current = event.pointerType;
    suppressClick.current = false;
    if (event.pointerType !== 'touch' && event.pointerType !== 'pen') return;
    const { pointerId, clientX: x, clientY: y } = event;
    press.current = {
      pointerId,
      x,
      y,
      timer: window.setTimeout(() => {
        suppressClick.current = true;
        onToggleSelect();
      }, longPressMs),
    };
  };

  const endPress = (event: PointerEvent<HTMLButtonElement>) => {
    const active = press.current;
    if (!active || active.pointerId !== event.pointerId) return;
    window.clearTimeout(active.timer);
    press.current = null;
  };

  const movePress = (event: PointerEvent<HTMLButtonElement>) => {
    const active = press.current;
    if (active && Math.hypot(event.clientX - active.x, event.clientY - active.y) > longPressSlop) endPress(event);
  };

  const activateEntry = (event: MouseEvent<HTMLButtonElement>) => {
    if (suppressClick.current && event.detail > 0) {
      suppressClick.current = false;
      return;
    }
    if (touchSelectionMode) {
      onToggleSelect();
      return;
    }

    const mouseClick = event.detail > 0 && (lastPointerType.current ? lastPointerType.current === 'mouse' : !touchSelection);
    if (folder && mouseClick) {
      if (event.ctrlKey || event.metaKey) {
        onToggleSelect();
        return;
      }
      if (folderOpenMode === 'double-click' && event.detail !== 2) {
        onSelect();
        return;
      }
    }
    onOpen();
  };

  const entryButtonProps = {
    'aria-label': touchSelectionMode ? entry.name : openLabel,
    'aria-pressed': touchSelectionMode ? selected : undefined,
    'aria-description': selected && !touchSelectionMode ? '已选中' : undefined,
    onClick: activateEntry,
    onKeyDown: handleKeyDown,
    onPointerDown: startPress,
    onPointerMove: movePress,
    onPointerUp: endPress,
    onPointerCancel: endPress,
    onLostPointerCapture: endPress,
  };

  const stop = (event: MouseEvent) => event.stopPropagation();

  const openMenu = (event: MouseEvent<HTMLElement>) => {
    event.stopPropagation();
    onOpenMenu(event.currentTarget);
  };

  const checkbox = touchSelectionMode && (
    <Checkbox
      size="small"
      checked={selected}
      onChange={onToggleSelect}
      onClick={stop}
      slotProps={{ input: { 'aria-label': `${selected ? '取消选择' : '选择'} ${entry.name}` } }}
      sx={{
        p: 0.5,
        flexShrink: 0,
        width: 44,
        height: 44,
        color: 'var(--md-sys-color-outline)',
        '&.Mui-checked': { color: 'var(--md-sys-color-primary)' },
        ...(fileTile && {
          position: 'absolute',
          top: 8,
          left: 8,
          '& .MuiSvgIcon-root': {
            boxSizing: 'content-box',
            p: 0.5,
            borderRadius: 1,
            bgcolor: 'var(--md-sys-color-surface)',
          },
        }),
        ...(folderTile && { position: { xs: 'absolute', sm: 'static' }, top: 2, right: 48 }),
      }}
    />
  );

  const commonSx = {
    borderRadius: mdRadius.control,
    bgcolor: selected ? 'var(--md-sys-color-secondary-container)' : view === 'grid' ? mdSurface.card : 'transparent',
    color: selected ? 'var(--md-sys-color-on-secondary-container)' : 'text.primary',
    touchAction: 'manipulation',
    '@media (any-pointer: coarse)': { WebkitTouchCallout: 'none', userSelect: 'none' },
    [motionAllowed]: { transition: 'background-color 150ms ease' },
    '&:hover': {
      bgcolor: selected
        ? 'color-mix(in srgb, var(--md-sys-color-on-secondary-container) 8%, var(--md-sys-color-secondary-container))'
        : mdSurface.elevated,
    },
  } as const;

  const moreButton = (
    <IconButton
      size="small"
      aria-label={`${entry.name} 更多操作`}
      onClick={openMenu}
      sx={{
        color: 'inherit',
        opacity: 0.75,
        '&:hover': { opacity: 1 },
        ...(folderTile && { position: { xs: 'absolute', sm: 'static' }, top: 2, right: 4 }),
      }}
    >
      <MoreVertRoundedIcon fontSize="small" />
    </IconButton>
  );

  if (view === 'list') {
    const entryColumns = touchSelectionMode ? '44px minmax(0, 1fr)' : 'minmax(0, 1fr)';
    return (
      <List disablePadding>
        <ListItem
          disableGutters
          onContextMenu={handleRightClick}
          sx={{
            ...commonSx,
            display: 'grid',
            gridTemplateColumns: { xs: `${entryColumns} auto`, lg: `${entryColumns} 156px 104px minmax(40px, max-content)` },
            alignItems: 'center',
            gap: 1.5,
            pl: { xs: 0.5, md: 1 },
            pr: 0.5,
            py: 1,
          }}
        >
          {checkbox}
          <ListItemButton
            component="button"
            type="button"
            disableGutters
            {...entryButtonProps}
            sx={{ ...openButtonSx, display: 'flex', alignItems: 'center', gap: { xs: 1, md: 1.25 }, minHeight: 44, py: 0.5 }}
          >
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
          </ListItemButton>
          <Typography
            component="span"
            variant="body2"
            className="md-tabular"
            sx={{ display: { xs: 'none', lg: 'block' }, opacity: 0.72, fontSize: '0.8125rem' }}
            noWrap
          >
            {modified}
          </Typography>
          <Typography
            component="span"
            variant="body2"
            className="md-tabular"
            sx={{ display: { xs: 'none', lg: 'block' }, opacity: 0.72, fontSize: '0.8125rem' }}
            noWrap
          >
            {size}
          </Typography>
          {moreButton}
        </ListItem>
      </List>
    );
  }

  if (folder) {
    return (
      <Card
        onContextMenu={handleRightClick}
        className="md-morph"
        sx={{
          ...commonSx,
          position: 'relative',
          display: 'flex',
          alignItems: 'center',
          gap: { xs: 0.5, md: 1 },
          minHeight: 56,
          pl: { xs: 0, sm: 1.5 },
          pr: { xs: 0, sm: 1 },
        }}
      >
        <ButtonBase
          type="button"
          {...entryButtonProps}
          sx={{
            ...openButtonSx,
            display: 'flex',
            flex: 1,
            flexDirection: { xs: 'column', sm: 'row' },
            alignItems: { xs: 'stretch', sm: 'center' },
            gap: 1,
            minHeight: 44,
            p: { xs: 1.5, sm: 0 },
          }}
        >
          <EntryIcon kind="folder" size={24} />
          <Typography component="span" variant="body2" noWrap title={entry.name} sx={{ flex: 1, minWidth: 0, fontWeight: 500 }}>
            {entry.name}
          </Typography>
        </ButtonBase>
        {checkbox}
        {moreButton}
      </Card>
    );
  }

  return (
    <Card
      onContextMenu={handleRightClick}
      className="md-morph"
      sx={{
        ...commonSx,
        position: 'relative',
        minWidth: 0,
        borderRadius: mdRadius.tile,
      }}
    >
      <ButtonBase
        type="button"
        {...entryButtonProps}
        sx={{ ...openButtonSx, display: 'block', width: '100%', height: '100%', borderRadius: mdRadius.tile }}
      >
        <Box
          sx={{
            position: 'relative',
            height: { xs: 112, sm: 128 },
            m: 1,
            borderRadius: mdRadius.control,
            bgcolor: mdSurface.elevated,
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
        </Box>
        <Box sx={{ pl: 1.5, pr: { xs: 6, md: 5 }, pt: 0.5, pb: 1.5 }}>
          <Typography component="span" variant="body2" noWrap title={entry.name} sx={{ display: 'block', fontWeight: 500 }}>
            {entry.name}
          </Typography>
          <Typography
            component="span"
            variant="caption"
            className="md-tabular"
            sx={{ display: 'flex', flexWrap: 'wrap', columnGap: 0.75, opacity: 0.72 }}
          >
            <span>{size}</span>
            <span>{modified}</span>
          </Typography>
        </Box>
      </ButtonBase>
      {checkbox}
      <Box sx={{ position: 'absolute', bottom: 8, right: 4 }}>{moreButton}</Box>
    </Card>
  );
}
