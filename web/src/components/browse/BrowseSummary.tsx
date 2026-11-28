import { Typography } from '@mui/material';
import type { Stats } from '../../types';
import { formatBytes } from '../../util';

/** Live region summarising load state, filter results, and directory-wide statistics. */
export default function BrowseSummary({
  error,
  loading,
  filtered,
  displayedCount,
  matchedCount,
  folderCount,
  fileCount,
  cursor,
  stats,
}: {
  error?: string;
  loading: boolean;
  filtered: boolean;
  displayedCount: number;
  matchedCount: number;
  folderCount: number;
  fileCount: number;
  cursor: string | null;
  stats: Stats | null;
}) {
  const summary = error
    ? '目录加载失败'
    : loading
      ? '正在加载…'
      : filtered
        ? `显示 ${displayedCount} 项${displayedCount < matchedCount ? `（已找到 ${matchedCount} 项）` : ''}`
        : `本级 ${folderCount} 个文件夹、${fileCount} 个文件${cursor ? '（已加载）' : ''}${
            stats
              ? `；含子目录共 ${stats.folders} 个文件夹、${stats.files} 个文件，合计 ${formatBytes(stats.bytes)}${stats.complete ? '' : '（部分）'}`
              : ''
          }`;

  return (
    <Typography
      component="p"
      variant="body2"
      role="status"
      aria-live="polite"
      color="text.secondary"
      className="md-tabular"
      sx={{ mt: 0.75, mb: 2, minHeight: 20 }}
    >
      {summary}
    </Typography>
  );
}
