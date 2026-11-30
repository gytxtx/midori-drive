import { useEffect, useState } from 'react';
import { api } from '../../api';

/**
 * Shared cursor-stack paging for activity lists. `keepPolling` re-fetches the current page every
 * 1800ms while it returns true (used by publish jobs that are still queueing/copying).
 */
export function useRecordPage<T extends { cursor: number | null }>(endpoint: string, keepPolling?: (page: T) => boolean) {
  const [trail, setTrail] = useState<number[]>([]);
  const [result, setResult] = useState<{ before: number | null; page: T }>();
  const [failedRevision, setFailedRevision] = useState<number>();
  const [revision, setRevision] = useState(0);
  const before = trail.at(-1) ?? null;
  const page = result?.before === before ? result.page : undefined;

  useEffect(() => {
    const controller = new AbortController();
    let timer: number | undefined;
    const load = async () => {
      try {
        const url = before === null ? endpoint : `${endpoint}${endpoint.includes('?') ? '&' : '?'}before=${before}`;
        const next = await api<T>(url, { signal: controller.signal });
        if (controller.signal.aborted) return;
        setResult({ before, page: next });
        setFailedRevision(undefined);
        if (keepPolling?.(next)) timer = window.setTimeout(load, 1800);
      } catch {
        if (controller.signal.aborted) return;
        setFailedRevision(revision);
      }
    };
    void load();
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [before, endpoint, keepPolling, revision]);

  const refresh = () => {
    setRevision((value) => value + 1);
  };
  const older = () => {
    const cursor = page?.cursor;
    if (!cursor) return;
    setFailedRevision(undefined);
    setTrail((previous) => [...previous, cursor]);
  };
  const newer = () => {
    setFailedRevision(undefined);
    setTrail((previous) => previous.slice(0, -1));
  };

  return { page, error: failedRevision === revision, refresh, older, newer, hasNewer: before !== null };
}
