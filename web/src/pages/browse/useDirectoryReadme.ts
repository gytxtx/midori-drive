import { useEffect, useRef, useState } from 'react';
import { api } from '../../api';
import type { Entry, Space } from '../../types';
import { driveApi, withAccount } from '../../util';

/** README.md content for the active directory, checked only after the listing is fully loaded. */
export function useDirectoryReadme({
  space,
  accountId,
  path,
  entries,
  cursor,
  loading,
  searching,
  directoryScope,
  reloadToken,
}: {
  space: Space;
  accountId?: string;
  path: string;
  entries: Entry[];
  cursor: string | null;
  loading: boolean;
  searching: boolean;
  directoryScope: string;
  reloadToken: number;
}) {
  const [readme, setReadme] = useState<string | null>(null);
  const readmeRequestedRef = useRef('');
  const readmeAbortRef = useRef<AbortController | null>(null);
  const readmeScope = `${directoryScope}|${reloadToken}`;

  // biome-ignore lint/correctness/useExhaustiveDependencies: search and directory scope intentionally reset README state
  useEffect(() => {
    readmeRequestedRef.current = '';
    readmeAbortRef.current?.abort();
    readmeAbortRef.current = null;
    setReadme(null);
    return () => {
      readmeAbortRef.current?.abort();
      readmeAbortRef.current = null;
    };
  }, [readmeScope, searching]);

  useEffect(() => {
    if (searching || loading) return;
    const hasReadme = entries.some((entry) => entry.type === 'file' && entry.name.toLowerCase() === 'readme.md');
    // Only a fully loaded listing can prove the directory has no README.md.
    if (!hasReadme && cursor === null) return;
    if (readmeRequestedRef.current === readmeScope) return;
    readmeRequestedRef.current = readmeScope;
    const controller = new AbortController();
    readmeAbortRef.current = controller;
    api<{ content: string }>(withAccount(`${driveApi(space, 'readme')}?path=${encodeURIComponent(path)}`, accountId), {
      signal: controller.signal,
    })
      .then((value) => {
        if (!controller.signal.aborted) setReadme(value.content);
      })
      .catch(() => undefined);
  }, [accountId, cursor, entries, loading, path, readmeScope, searching, space]);

  return readme;
}
