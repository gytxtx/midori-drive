import { useEffect, useRef, useState } from 'react';
import { api } from './api';
import { errorMessage } from './errors';
import type { Entry, ListResponse } from './types';

const emptyEntries: Entry[] = [];

export function entryKey(entry: Entry): string {
  return `${entry.type}:${entry.name}`;
}

type State = {
  key: string;
  data?: ListResponse;
  error?: string;
  loadingMore?: boolean;
};

export function useBrowseDirectory(url: string | null, revision: number) {
  const key = JSON.stringify([url, revision]);
  const [state, setState] = useState<State>();
  const request = useRef<{ controller: AbortController; key: string; loadingMore: boolean } | undefined>(undefined);
  const current = state?.key === key ? state : undefined;

  useEffect(() => {
    if (!url) return;
    const controller = new AbortController();
    request.current = { controller, key, loadingMore: false };
    api<ListResponse>(url, { signal: controller.signal })
      .then((data) => {
        if (!controller.signal.aborted) {
          const entries = [...new Map(data.entries.map((entry) => [entryKey(entry), entry])).values()];
          setState({ key, data: { ...data, entries } });
        }
      })
      .catch((cause: unknown) => {
        if (!controller.signal.aborted) setState({ key, error: errorMessage(cause, '目录加载失败') });
      });
    return () => controller.abort();
  }, [key, url]);

  async function loadMore() {
    const active = request.current;
    const cursor = current?.data?.cursor;
    if (!url || !cursor || active?.key !== key || active.loadingMore || active.controller.signal.aborted) return;
    active.loadingMore = true;
    setState((previous) => (previous?.key === key ? { ...previous, loadingMore: true } : previous));
    try {
      const next = await api<ListResponse>(`${url}&cursor=${encodeURIComponent(cursor)}`, { signal: active.controller.signal });
      if (active.controller.signal.aborted) return;
      setState((previous) => {
        if (previous?.key !== key || !previous.data) return previous;
        const entries = new Map(previous.data.entries.map((entry) => [entryKey(entry), entry]));
        for (const entry of next.entries) entries.set(entryKey(entry), entry);
        return { key, data: { ...next, entries: [...entries.values()] } };
      });
    } catch (cause) {
      if (!active.controller.signal.aborted) throw cause;
    } finally {
      active.loadingMore = false;
      if (!active.controller.signal.aborted) {
        setState((previous) => (previous?.key === key && previous.loadingMore ? { ...previous, loadingMore: false } : previous));
      }
    }
  }

  return {
    entries: current?.data?.entries ?? emptyEntries,
    cursor: current?.data?.cursor ?? null,
    rootMount: current?.data?.rootMount,
    error: current?.error,
    loading: Boolean(url && !current),
    loadingMore: Boolean(current?.loadingMore),
    loadMore,
  };
}
