import { type Dispatch, type DragEvent, type SetStateAction, useRef, useState } from 'react';
import { droppedFiles, type UploadFile } from '../../folder-upload';
import type { Space } from '../../types';
import type { UploadTarget } from '../../upload-queue';
import type { BrowseSnack } from './useBrowseDialogs';

/** Drag-and-drop upload handlers scoped to the active directory. */
export function useDragDropUpload({
  canUpload,
  space,
  path,
  accountId,
  enqueueFiles,
  setSnack,
}: {
  canUpload: boolean;
  space: Space;
  path: string;
  accountId?: string;
  enqueueFiles: (files: UploadFile[], target: UploadTarget) => void;
  setSnack: Dispatch<SetStateAction<BrowseSnack>>;
}) {
  const [draggingOver, setDraggingOver] = useState(false);
  const dragDepthRef = useRef(0);

  const handleDragEnter = (event: DragEvent) => {
    if (!canUpload || !event.dataTransfer.types.includes('Files')) return;
    event.preventDefault();
    dragDepthRef.current += 1;
    setDraggingOver(true);
  };

  const handleDragOver = (event: DragEvent) => {
    if (!canUpload || !event.dataTransfer.types.includes('Files')) return;
    event.preventDefault();
  };

  const handleDragLeave = (event: DragEvent) => {
    if (!canUpload || !event.dataTransfer.types.includes('Files')) return;
    event.preventDefault();
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (dragDepthRef.current === 0) setDraggingOver(false);
  };

  const handleDrop = (event: DragEvent) => {
    if (!canUpload || !event.dataTransfer.types.includes('Files')) return;
    event.preventDefault();
    dragDepthRef.current = 0;
    setDraggingOver(false);
    void droppedFiles(event.dataTransfer).then(
      (dropped) => enqueueFiles(dropped, { space, path, accountId }),
      () => setSnack({ message: '无法读取拖入的文件夹，请使用「+ 新建」重新选择。', severity: 'error' }),
    );
  };

  return { draggingOver, setDraggingOver, dragDepthRef, handleDragEnter, handleDragOver, handleDragLeave, handleDrop };
}
