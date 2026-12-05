import MoreVertRoundedIcon from '@mui/icons-material/MoreVert';
import { Box, ButtonBase, Card, Checkbox, IconButton, TableCell, TableRow, Typography } from '@mui/material';
import { type KeyboardEvent, type MouseEvent, type PointerEvent, useEffect, useRef, useState } from 'react';
import { useAccountScope } from '../account-scope';
import { mdRadius, mdStateLayer, mdSurface, motionAllowed } from '../theme';
import type { Entry, FolderOpenMode, Space } from '../types';
import { fileExtension, fileKind, fileUrl, formatBytes, formatFileModifiedDate, joinPath } from '../util';
import EntryIcon from './EntryIcon';

export type ViewMode = 'grid' | 'list';

interface Props {
  entry: Entry;
  path: string;
  space: Space;
  view: ViewMode;
  folderOpenMode: FolderOpenMode;
  selected: boolean;
  /** Touch multi-select mode: a selection exists and was built by touch. The only criterion for checkboxes and touch taps. */
  touchSelectionMode?: boolean;
  onOpen: () => void;
  onSelect: () => void;
  onToggleSelect: (touch?: boolean) => void;
  onSelectRange: (additive: boolean) => void;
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

function pointerType(event: MouseEvent): string | undefined {
  const native = event.nativeEvent;
  if ('pointerType' in native && typeof native.pointerType === 'string') return native.pointerType;
}

function isTouch(type: string): boolean {
  return type === 'touch' || type === 'pen';
}

export default function FileCard({
  entry,
  path,
  space,
  view,
  folderOpenMode,
  selected,
  touchSelectionMode = false,
  onOpen,
  onSelect,
  onToggleSelect,
  onSelectRange,
  onOpenMenu,
  onContextMenu,
}: Props) {
  const accountId = useAccountScope();
  const [imageFailed, setImageFailed] = useState(false);
  const press = useRef<{ pointerId: number; x: number; y: number; timer: number } | null>(null);
  const lastPointerType = useRef('');
  const mouseActivation = useRef(false);
  const suppressClick = useRef(false);
  const folder = entry.type === 'folder';
  const fileTile = view === 'grid' && !folder;
  const folderTile = view === 'grid' && folder;
  const kind = folder ? 'folder' : fileKind(entry.name, entry.contentType);
  const showImage = !folder && kind === 'image' && !['heic', 'heif'].includes(fileExtension(entry.name)) && !imageFailed;
  const size = folder ? '—' : formatBytes(entry.size);
  const modified = folder ? undefined : formatFileModifiedDate(entry.modified);
  const modifiedTime = modified && (
    <time dateTime={modified.dateTime} title={modified.full}>
      {modified.label}
    </time>
  );
  const openLabel = `${folder ? '打开文件夹' : '打开文件'} ${entry.name}`;

  useEffect(() => () => window.clearTimeout(press.current?.timer), []);

  const handleKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (event.key === ' ' && (event.shiftKey || event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      if (event.repeat) return;
      if (event.shiftKey) onSelectRange(event.ctrlKey || event.metaKey);
      else onToggleSelect();
    } else if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) {
      event.preventDefault();
      const rect = event.currentTarget.getBoundingClientRect();
      onContextMenu({ top: Math.round(rect.top + rect.height / 2), left: Math.round(rect.left + rect.width / 2) });
    }
  };

  const handleRightClick = (event: MouseEvent) => {
    event.preventDefault();
    const type = pointerType(event) || (event.button === 2 ? 'mouse' : lastPointerType.current);
    if (press.current || isTouch(type)) return;
    onContextMenu({ top: event.clientY, left: event.clientX });
  };

  const startPress = (event: PointerEvent<HTMLButtonElement>) => {
    if (!event.isPrimary || event.button !== 0) return;
    lastPointerType.current = event.pointerType;
    suppressClick.current = false;
    if (!isTouch(event.pointerType)) return;
    const { pointerId, clientX: x, clientY: y } = event;
    press.current = {
      pointerId,
      x,
      y,
      timer: window.setTimeout(() => {
        suppressClick.current = true;
        onToggleSelect(true);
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
    if (active?.pointerId === event.pointerId && Math.hypot(event.clientX - active.x, event.clientY - active.y) > longPressSlop) {
      suppressClick.current = true;
      endPress(event);
    }
  };

  const activateEntry = (event: MouseEvent<HTMLButtonElement>) => {
    const keyboard = event.detail === 0;
    const touch = !keyboard && isTouch(pointerType(event) || lastPointerType.current);
    lastPointerType.current = '';
    mouseActivation.current = !keyboard && !touch && !suppressClick.current;

    if (!keyboard && suppressClick.current) {
      suppressClick.current = false;
      return;
    }
    // Touch and keyboard activation have no modifier keys, so the only switch is the single
    // touch-selection criterion. A mouse-built selection therefore opens on a finger tap instead
    // of silently growing, matching the affordances (no checkboxes) shown on hybrid devices.
    if (keyboard || touch) {
      if (touchSelectionMode) onToggleSelect(touch);
      else onOpen();
      return;
    }

    const additive = event.ctrlKey || event.metaKey;
    if (event.shiftKey) onSelectRange(additive);
    else if (additive) onToggleSelect();
    else if (event.detail !== 1) return;
    else if (folder && folderOpenMode === 'double-click') onSelect();
    else onOpen();
  };

  const entryButtonProps = {
    'aria-label': touchSelectionMode ? entry.name : openLabel,
    'aria-pressed': touchSelectionMode ? selected : undefined,
    'aria-description': selected && !touchSelectionMode ? '已选中' : undefined,
    onClick: activateEntry,
    onDoubleClick: (event: MouseEvent<HTMLButtonElement>) => {
      if (mouseActivation.current && folder && folderOpenMode === 'double-click' && !event.ctrlKey && !event.metaKey && !event.shiftKey) {
        onOpen();
      }
    },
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
      onChange={() => onToggleSelect(true)}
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
            borderRadius: mdRadius.badge,
            bgcolor: mdSurface.pane,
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
    [motionAllowed]: {
      transition:
        'background-color var(--md-sys-motion-duration-short3) var(--md-sys-motion-easing-standard), color var(--md-sys-motion-duration-short3) var(--md-sys-motion-easing-standard)',
    },
    '@media (hover: hover)': {
      '&:hover': {
        bgcolor: selected
          ? mdStateLayer('var(--md-sys-color-secondary-container)', 'var(--md-sys-color-on-secondary-container)')
          : mdSurface.elevated,
      },
    },
  } as const;

  const moreButton = (
    <IconButton
      size="small"
      aria-label={`${entry.name} 更多操作`}
      onClick={openMenu}
      sx={{
        color: selected ? 'inherit' : 'text.secondary',
        ...(view === 'list' && { width: 44, height: 44 }),
        ...(fileTile && {
          color: 'text.secondary',
          bgcolor: mdSurface.pane,
          '&:hover': { bgcolor: mdSurface.highest },
        }),
        ...(view === 'grid' && {
          width: 44,
          height: 44,
          ...(folder ? { position: { xs: 'absolute', sm: 'static' }, top: 2, right: 4 } : {}),
        }),
      }}
    >
      <MoreVertRoundedIcon fontSize="small" />
    </IconButton>
  );

  if (view === 'list') {
    return (
      <TableRow onContextMenu={handleRightClick} sx={{ ...commonSx, '& > td': { color: 'inherit' } }}>
        <TableCell>
          <Box sx={{ display: 'flex', alignItems: 'center' }}>
            {checkbox}
            <ButtonBase
              type="button"
              {...entryButtonProps}
              sx={{ ...openButtonSx, flex: 1, justifyContent: 'flex-start', gap: 1.5, minHeight: 52, py: 0.5 }}
            >
              <EntryIcon kind={kind} size={22} />
              <Box component="span" sx={{ minWidth: 0 }}>
                <Typography component="span" variant="body2" noWrap title={entry.name} sx={{ display: 'block', fontWeight: 500 }}>
                  {entry.name}
                </Typography>
                <Typography
                  component="span"
                  variant="caption"
                  className="browse-list-subtitle md-tabular"
                  sx={{ display: 'flex', flexWrap: 'wrap', columnGap: 1, color: selected ? 'inherit' : 'text.secondary' }}
                >
                  {folder ? '文件夹' : <span>{size}</span>}
                  {modifiedTime}
                </Typography>
              </Box>
            </ButtonBase>
          </Box>
        </TableCell>
        <TableCell className="browse-list-date">
          <Typography component="span" variant="body2" className="md-tabular" color="text.secondary" noWrap>
            {modifiedTime ?? '—'}
          </Typography>
        </TableCell>
        <TableCell className="browse-list-size">
          <Typography component="span" variant="body2" className="md-tabular" color="text.secondary" noWrap>
            {size}
          </Typography>
        </TableCell>
        <TableCell className="browse-list-actions" align="right">
          {moreButton}
        </TableCell>
      </TableRow>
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
          minHeight: 64,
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
          <Box
            component="span"
            sx={{
              display: 'grid',
              placeItems: 'center',
              width: 36,
              height: 36,
              flexShrink: 0,
              borderRadius: mdRadius.badge,
              bgcolor: 'var(--md-sys-color-primary-container)',
              '& .MuiSvgIcon-root': { color: 'var(--md-sys-color-on-primary-container)' },
            }}
          >
            <EntryIcon kind="folder" size={24} />
          </Box>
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
            aspectRatio: '4 / 3',
            maxHeight: 176,
            m: 1,
            borderRadius: mdRadius.control,
            bgcolor: selected ? mdSurface.pane : mdSurface.elevated,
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
            <EntryIcon kind={kind} size={44} />
          )}
        </Box>
        <Box sx={{ px: 1.5, pt: 0.5, pb: 1.5 }}>
          <Typography component="span" variant="body2" noWrap title={entry.name} sx={{ display: 'block', fontWeight: 500 }}>
            {entry.name}
          </Typography>
          <Typography
            component="span"
            variant="caption"
            className="md-tabular"
            sx={{ display: 'flex', flexWrap: 'wrap', columnGap: 1, color: selected ? 'inherit' : 'text.secondary' }}
          >
            <span>{size}</span>
            {modifiedTime}
          </Typography>
        </Box>
      </ButtonBase>
      {checkbox}
      <Box sx={{ position: 'absolute', top: 12, right: 12 }}>{moreButton}</Box>
    </Card>
  );
}
