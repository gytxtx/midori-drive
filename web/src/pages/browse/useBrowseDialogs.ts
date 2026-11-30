import { useState } from 'react';
import type { ContextMenuState } from '../../components/browse/EntryContextMenu';
import type { Entry, FileEntry } from '../../types';

export type BrowseSnack = { message: string; severity: 'success' | 'error'; queued?: boolean } | null;

/** Entries queued for deletion, captured together with the directory they were listed from. */
export interface PendingDelete {
  path: string;
  entries: Entry[];
}

/** All browse overlay state and open/close helpers, including the mkdir input and snackbar. */
export function useBrowseDialogs() {
  const [infoOpen, setInfoOpen] = useState(false);
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);
  const [preview, setPreview] = useState<FileEntry | null>(null);
  const [shareTarget, setShareTarget] = useState<{ entry: Entry; path: string } | null>(null);
  const [publishTarget, setPublishTarget] = useState<{ file: FileEntry; path: string } | null>(null);
  const [moveEntries, setMoveEntries] = useState<Entry[] | null>(null);
  const [pendingDelete, setPendingDelete] = useState<PendingDelete | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [mkdirOpen, setMkdirOpen] = useState(false);
  const [folderNameInput, setFolderNameInputState] = useState('');
  const [mkdirError, setMkdirError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [mobileOptionsOpen, setMobileOptionsOpen] = useState(false);
  const [snack, setSnack] = useState<BrowseSnack>(null);

  const openInfo = () => setInfoOpen(true);
  const closeInfo = () => setInfoOpen(false);
  const toggleInfo = () => setInfoOpen((current) => !current);

  const openContextMenu = (state: ContextMenuState) => setContextMenu(state);
  const closeContextMenu = () => setContextMenu(null);

  const openPreview = (file: FileEntry) => setPreview(file);
  const closePreview = () => setPreview(null);

  const openShare = (target: { entry: Entry; path: string }) => setShareTarget(target);
  const closeShare = () => setShareTarget(null);

  const openPublish = (target: { file: FileEntry; path: string }) => setPublishTarget(target);
  const closePublish = () => setPublishTarget(null);

  const openMove = (entries: Entry[]) => setMoveEntries(entries);
  const closeMove = () => setMoveEntries(null);

  const openDelete = (path: string, entries: Entry[]) => setPendingDelete({ path, entries });
  const closeDelete = () => setPendingDelete(null);

  const openMkdir = () => {
    setMkdirError(null);
    setMkdirOpen(true);
  };
  const closeMkdir = () => {
    setMkdirOpen(false);
    setMkdirError(null);
  };

  /** Typing a new name clears the previous inline error. */
  const setFolderNameInput = (value: string) => {
    setFolderNameInputState(value);
    setMkdirError(null);
  };

  const openMobileOptions = () => setMobileOptionsOpen(true);
  const closeMobileOptions = () => setMobileOptionsOpen(false);

  const closeSnack = () => setSnack(null);

  /** Mirrors the original directory-scope reset sequence for every overlay state. */
  const reset = () => {
    setContextMenu(null);
    setMobileOptionsOpen(false);
    setInfoOpen(false);
    setPreview(null);
    setShareTarget(null);
    setPublishTarget(null);
    setMoveEntries(null);
    setPendingDelete(null);
    setDeleting(false);
    setMkdirOpen(false);
    setFolderNameInputState('');
    setMkdirError(null);
  };

  return {
    infoOpen,
    openInfo,
    closeInfo,
    toggleInfo,
    contextMenu,
    openContextMenu,
    closeContextMenu,
    preview,
    openPreview,
    closePreview,
    shareTarget,
    openShare,
    closeShare,
    publishTarget,
    openPublish,
    closePublish,
    moveEntries,
    openMove,
    closeMove,
    pendingDelete,
    openDelete,
    closeDelete,
    deleting,
    setDeleting,
    mkdirOpen,
    openMkdir,
    closeMkdir,
    folderNameInput,
    setFolderNameInput,
    mkdirError,
    setMkdirError,
    creating,
    setCreating,
    mobileOptionsOpen,
    openMobileOptions,
    closeMobileOptions,
    snack,
    setSnack,
    closeSnack,
    reset,
  };
}
