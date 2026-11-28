import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../../api';
import type { Space, Stats } from '../../types';
import type { UploadTarget } from '../../upload-queue';
import { driveApi, withAccount } from '../../util';

/** Directory size statistics plus the reload token shared with the directory listing. */
export function useBrowseStats({
  space,
  accountId,
  path,
  searching,
}: {
  space: Space;
  accountId?: string;
  path: string;
  searching: boolean;
}) {
  const [stats, setStats] = useState<Stats | null>(null);
  const [reloadToken, setReloadToken] = useState(0);
  const freshStatsRef = useRef(false);

  const reload = useCallback(() => {
    freshStatsRef.current = true;
    setReloadToken((value) => value + 1);
    window.dispatchEvent(new Event('md-stats-changed'));
  }, []);

  useEffect(() => {
    const onUploadDone = (event: Event) => {
      const detail = (event as CustomEvent<{ targets?: UploadTarget[] }>).detail;
      const targets = detail?.targets ?? [];
      const matchesHere = targets.some(
        (target) =>
          target.space === space &&
          target.accountId === accountId &&
          (target.path === path || target.path.startsWith(path ? `${path}/` : '')),
      );
      if (matchesHere) reload();
    };
    window.addEventListener('md-upload-done', onUploadDone);
    return () => window.removeEventListener('md-upload-done', onUploadDone);
  }, [space, path, accountId, reload]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: reloadToken intentionally triggers a fresh size request
  useEffect(() => {
    if (searching) return;
    let cancelled = false;
    const fresh = freshStatsRef.current;
    freshStatsRef.current = false;
    setStats(null);
    api<Stats>(withAccount(`${driveApi(space, 'size')}?path=${encodeURIComponent(path)}&fresh=${fresh ? '1' : '0'}`, accountId))
      .then((value) => {
        if (!cancelled) setStats(value);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [path, reloadToken, space, accountId, searching]);

  return { stats, reloadToken, reload };
}
