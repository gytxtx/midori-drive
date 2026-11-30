import { Alert, Button, Snackbar } from '@mui/material';
import { Link } from 'react-router-dom';
import { entryKey } from '../../browse-directory';
import { mdMobileNavOffset } from '../../theme';
import type { Entry, FileEntry, Space } from '../../types';
import MoveDialog from '../MoveDialog';
import PreviewDialog from '../PreviewDialog';
import PublishDialog from '../PublishDialog';
import ShareDialog from '../ShareDialog';
import { DeleteConfirmDialog, MkdirDialog } from './BrowseDialogs';
import EntryContextMenu, { type ContextMenuState } from './EntryContextMenu';

interface BrowseOverlaysProps {
  space: Space;
  path: string;
  privateSpace: boolean;
  canManage: boolean;
  canShare: boolean;
  canPublish: boolean;
  contextMenu: ContextMenuState | null;
  selected: Set<string>;
  contextMenuCanDelete: boolean;
  contextMenuCanShare: boolean;
  contextMenuCanPublish: boolean;
  contextMenuCanMove: boolean;
  preview: FileEntry | null;
  adjacentPreview: { previous?: () => void; next?: () => void } | undefined;
  shareTarget: { entry: Entry; path: string } | null;
  publishTarget: { file: FileEntry; path: string } | null;
  moveEntries: Entry[] | null;
  pendingDelete: Entry[] | null;
  deleting: boolean;
  mkdirOpen: boolean;
  folderNameInput: string;
  mkdirError: string | null;
  creating: boolean;
  snack: { message: string; severity: 'success' | 'error'; queued?: boolean } | null;
  onCloseContextMenu: () => void;
  onOpen: (entry: Entry) => void;
  onDownload: (entry: Entry) => void;
  onCopyLink: (entry: Entry) => void;
  onShare: (entry: Entry) => void;
  onPublish: (file: FileEntry) => void;
  onMove: (entries: Entry[]) => void;
  onToggleSelect: (entry: Entry) => void;
  onInfo: (entry: Entry) => void;
  onDelete: (entry: Entry) => void;
  onClosePreview: () => void;
  onCloseShare: () => void;
  onClosePublish: () => void;
  onCloseMove: () => void;
  onMoved: () => void;
  onPublishQueued: () => void;
  onCloseMkdir: () => void;
  onFolderNameChange: (value: string) => void;
  onCreateFolder: () => void;
  onCloseDelete: () => void;
  onConfirmDelete: () => void;
  onCloseSnack: () => void;
}

/** All portal overlays for the browse page: context menu, preview, share/publish/move, mkdir, delete, snackbar. */
export default function BrowseOverlays({
  space,
  path,
  privateSpace,
  canManage,
  canShare,
  canPublish,
  contextMenu,
  selected,
  contextMenuCanDelete,
  contextMenuCanShare,
  contextMenuCanPublish,
  contextMenuCanMove,
  preview,
  adjacentPreview,
  shareTarget,
  publishTarget,
  moveEntries,
  pendingDelete,
  deleting,
  mkdirOpen,
  folderNameInput,
  mkdirError,
  creating,
  snack,
  onCloseContextMenu,
  onOpen,
  onDownload,
  onCopyLink,
  onShare,
  onPublish,
  onMove,
  onToggleSelect,
  onInfo,
  onDelete,
  onClosePreview,
  onCloseShare,
  onClosePublish,
  onCloseMove,
  onMoved,
  onPublishQueued,
  onCloseMkdir,
  onFolderNameChange,
  onCreateFolder,
  onCloseDelete,
  onConfirmDelete,
  onCloseSnack,
}: BrowseOverlaysProps) {
  return (
    <>
      <EntryContextMenu
        state={contextMenu}
        space={space}
        canDelete={contextMenuCanDelete}
        canShare={contextMenuCanShare}
        canPublish={contextMenuCanPublish}
        canMove={contextMenuCanMove}
        selected={Boolean(contextMenu && selected.has(entryKey(contextMenu.entry)))}
        onClose={onCloseContextMenu}
        onOpen={onOpen}
        onDownload={onDownload}
        onCopyLink={onCopyLink}
        onShare={onShare}
        onPublish={onPublish}
        onMove={(entry) => onMove([entry])}
        onToggleSelect={onToggleSelect}
        onInfo={onInfo}
        onDelete={onDelete}
      />

      <PreviewDialog
        file={preview}
        path={path}
        space={space}
        navigation={adjacentPreview}
        onClose={onClosePreview}
        actions={
          preview && (canShare || canPublish) ? (
            <>
              {canShare && (
                <Button size="small" variant="outlined" onClick={() => onShare(preview)}>
                  分享
                </Button>
              )}
              {canPublish && (
                <Button size="small" variant="outlined" onClick={() => onPublish(preview)}>
                  发布
                </Button>
              )}
            </>
          ) : null
        }
      />

      {canShare && shareTarget && <ShareDialog {...shareTarget} onClose={onCloseShare} />}

      {privateSpace && canManage && moveEntries && <MoveDialog path={path} entries={moveEntries} onClose={onCloseMove} onMoved={onMoved} />}

      {canPublish && publishTarget && <PublishDialog {...publishTarget} onClose={onClosePublish} onQueued={onPublishQueued} />}

      <MkdirDialog
        open={canManage && mkdirOpen}
        value={folderNameInput}
        creating={creating}
        error={mkdirError}
        onChange={onFolderNameChange}
        onClose={onCloseMkdir}
        onCreate={onCreateFolder}
      />

      <DeleteConfirmDialog
        space={space}
        entries={canManage ? pendingDelete : null}
        deleting={deleting}
        onClose={onCloseDelete}
        onConfirm={onConfirmDelete}
      />

      <Snackbar
        open={Boolean(snack)}
        autoHideDuration={4000}
        onClose={onCloseSnack}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'center' }}
        sx={{ bottom: { xs: mdMobileNavOffset, md: 24 }, maxWidth: 'calc(100vw - 24px)' }}
      >
        <Alert
          severity={snack?.severity ?? 'info'}
          onClose={onCloseSnack}
          variant="filled"
          sx={
            snack?.severity === 'error'
              ? {
                  bgcolor: 'var(--md-sys-color-error-container)',
                  color: 'var(--md-sys-color-on-error-container)',
                  '& .MuiAlert-icon': { color: 'var(--md-sys-color-error)' },
                }
              : {
                  bgcolor: 'var(--md-sys-color-inverse-surface)',
                  color: 'var(--md-sys-color-inverse-on-surface)',
                  '& .MuiAlert-icon': { color: 'var(--md-sys-color-inverse-primary)' },
                  '& .MuiButton-root': { color: 'var(--md-sys-color-inverse-primary)' },
                }
          }
          action={
            snack?.queued ? (
              <Button component={Link} to="/publish" size="small" color="inherit">
                查看任务
              </Button>
            ) : undefined
          }
        >
          {snack?.message}
        </Alert>
      </Snackbar>
    </>
  );
}
