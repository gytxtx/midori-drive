import { useState } from 'react';
import type { ContextMenuState } from '../../components/browse/EntryContextMenu';
import type { Entry, FileEntry } from '../../types';

export type BrowseSnack = { message: string; severity: 'success' | 'error'; queued?: boolean } | null;

/** All browse overlay state and open/close helpers, including the mkdir input and snackbar. */
export function useBrowseDialogs() {
  const [infoOpen, setInfoOpen] = useState(false);
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);
  const [preview, setPreview] = useState<FileEntry | null>(null);
  const [shareTarget, setShareTarget] = useState<{ file: FileEntry; path: string } | null>(null);
  const [publishTarget, setPublishTarget] = useState<{ file: FileEntry; path: string } | null>(null);
  const [moveFiles, setMoveFiles] = useState<FileEntry[] | null>(null);
  const [pendingDelete, setPendingDelete] = useState<Entry[] | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [mkdirOpen, setMkdirOpen] = useState(false);
  const [folderNameInput, setFolderNameInput] = useState('');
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

  const openShare = (target: { file: FileEntry; path: string }) => setShareTarget(target);
  const closeShare = () => setShareTarget(null);

  const openPublish = (target: { file: FileEntry; path: string }) => setPublishTarget(target);
  const closePublish = () => setPublishTarget(null);

  const openMove = (files: FileEntry[]) => setMoveFiles(files);
  const closeMove = () => setMoveFiles(null);

  const openDelete = (entries: Entry[]) => setPendingDelete(entries);
  const closeDelete = () => setPendingDelete(null);

  const openMkdir = () => setMkdirOpen(true);
  const closeMkdir = () => setMkdirOpen(false);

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
    setMoveFiles(null);
    setPendingDelete(null);
    setDeleting(false);
    setMkdirOpen(false);
    setFolderNameInput('');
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
    moveFiles,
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
