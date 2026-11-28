export interface UploadFile {
  file: File;
  relativePath: string;
}

export function selectedFiles(files: FileList): UploadFile[] {
  return Array.from(files, (file) => ({ file, relativePath: file.webkitRelativePath || file.name }));
}

async function readEntry(entry: FileSystemEntry): Promise<UploadFile[]> {
  if (entry.isFile) {
    const file = await new Promise<File>((resolve, reject) => (entry as FileSystemFileEntry).file(resolve, reject));
    return [{ file, relativePath: entry.fullPath.replace(/^\//, '') }];
  }
  if (!entry.isDirectory) return [];
  const reader = (entry as FileSystemDirectoryEntry).createReader();
  const files: UploadFile[] = [];
  for (;;) {
    const batch = await new Promise<FileSystemEntry[]>((resolve, reject) => reader.readEntries(resolve, reject));
    if (!batch.length) return files;
    for (const child of batch) {
      for (const file of await readEntry(child)) files.push(file);
    }
  }
}

export async function droppedFiles(transfer: DataTransfer): Promise<UploadFile[]> {
  const fallback = selectedFiles(transfer.files);
  const entries = Array.from(transfer.items)
    .filter((item) => item.kind === 'file')
    .map((item) => ({ entry: item.webkitGetAsEntry?.(), file: item.getAsFile() }));
  if (!entries.some(({ entry }) => entry?.isDirectory)) return fallback;
  const result: UploadFile[] = [];
  for (const { entry, file } of entries) {
    if (entry) {
      for (const target of await readEntry(entry)) result.push(target);
    } else if (file) {
      result.push({ file, relativePath: file.name });
    }
  }
  return result;
}
