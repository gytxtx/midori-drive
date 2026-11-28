import { describe, expect, it } from 'vitest';
import { droppedFiles, selectedFiles, type UploadFile } from '../../../web/src/folder-upload';

function makeFile(name: string, relativePath?: string): File {
  const file = new File(['content'], name);
  if (relativePath !== undefined) {
    Object.defineProperty(file, 'webkitRelativePath', { value: relativePath });
  }
  return file;
}

function fileList(files: File[]): FileList {
  return files as unknown as FileList;
}

type FakeFileEntry = {
  isFile: boolean;
  isDirectory: boolean;
  fullPath: string;
  file: (resolve: (file: File) => void, reject: (error: unknown) => void) => void;
};

type FakeDirectoryEntry = {
  isFile: boolean;
  isDirectory: boolean;
  fullPath: string;
  createReader: () => { readEntries: (resolve: (entries: unknown[]) => void) => void };
};

function fileEntry(file: File, fullPath: string): FakeFileEntry {
  return {
    isFile: true,
    isDirectory: false,
    fullPath,
    file: (resolve) => resolve(file),
  };
}

function directoryEntry(
  fullPath: string,
  batches: unknown[][],
): FakeDirectoryEntry {
  let index = 0;
  return {
    isFile: false,
    isDirectory: true,
    fullPath,
    createReader: () => ({
      readEntries: (resolve) => {
        const batch = batches[index] ?? [];
        index += 1;
        resolve(batch);
      },
    }),
  };
}

function dataTransfer(files: File[], items: unknown[]): DataTransfer {
  return { files: fileList(files), items } as unknown as DataTransfer;
}

function paths(result: UploadFile[]): string[] {
  return result.map((entry) => entry.relativePath);
}

describe('selectedFiles', () => {
  it('uses webkitRelativePath when present', () => {
    const file = makeFile('a.txt', 'dir/sub/a.txt');
    const result = selectedFiles(fileList([file]));
    expect(result).toHaveLength(1);
    expect(result[0]!.file).toBe(file);
    expect(result[0]!.relativePath).toBe('dir/sub/a.txt');
  });

  it('falls back to the file name for ordinary selections', () => {
    expect(paths(selectedFiles(fileList([makeFile('a.txt'), makeFile('b.txt')])))).toEqual([
      'a.txt',
      'b.txt',
    ]);
  });

  it('returns an empty array for an empty selection', () => {
    expect(selectedFiles(fileList([]))).toEqual([]);
  });
});

describe('droppedFiles', () => {
  it('falls back to the transfer file list when nothing is a directory', async () => {
    const files = [makeFile('a.txt'), makeFile('b.txt')];
    const result = await droppedFiles(
      dataTransfer(files, [
        { kind: 'file', webkitGetAsEntry: () => undefined, getAsFile: () => files[0] },
      ]),
    );
    expect(paths(result)).toEqual(['a.txt', 'b.txt']);
  });

  it('ignores non-file items in the fallback path', async () => {
    const result = await droppedFiles(
      dataTransfer([makeFile('a.txt')], [
        { kind: 'string', webkitGetAsEntry: () => undefined, getAsFile: () => null },
      ]),
    );
    expect(paths(result)).toEqual(['a.txt']);
  });

  it('recursively reads directory entries with paths relative to the drop root', async () => {
    const a = makeFile('a.txt');
    const b = makeFile('b.txt');
    const root = directoryEntry('/dropped', [
      [fileEntry(a, '/dropped/a.txt'), directoryEntry('/dropped/sub', [[fileEntry(b, '/dropped/sub/b.txt')], []])],
      [],
    ]);
    const result = await droppedFiles(
      dataTransfer([], [{ kind: 'file', webkitGetAsEntry: () => root, getAsFile: () => a }]),
    );
    expect(paths(result)).toEqual(['dropped/a.txt', 'dropped/sub/b.txt']);
    expect(result[1]!.file).toBe(b);
  });

  it('keeps direct files that accompany a dropped directory', async () => {
    const nested = makeFile('nested.txt');
    const direct = makeFile('direct.txt');
    const root = directoryEntry('/root', [[fileEntry(nested, '/root/nested.txt')], []]);
    const result = await droppedFiles(
      dataTransfer([direct], [
        { kind: 'file', webkitGetAsEntry: () => root, getAsFile: () => nested },
        { kind: 'file', webkitGetAsEntry: () => undefined, getAsFile: () => direct },
      ]),
    );
    expect(paths(result)).toEqual(['root/nested.txt', 'direct.txt']);
  });

  it('omits directory items that yield no files', async () => {
    const empty = directoryEntry('/empty', [[]]);
    const result = await droppedFiles(
      dataTransfer([], [{ kind: 'file', webkitGetAsEntry: () => empty, getAsFile: () => null }]),
    );
    expect(result).toEqual([]);
  });
});
