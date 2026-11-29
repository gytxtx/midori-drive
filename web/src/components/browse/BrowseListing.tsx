import { Box, Button, Skeleton, Typography } from '@mui/material';
import type { ReactNode } from 'react';
import { entryKey } from '../../browse-directory';
import { mdRadius, mdSurface } from '../../theme';
import type { Entry, FolderOpenMode, Space } from '../../types';
import FileCard, { type ViewMode } from '../FileCard';
import { BrowseEmptyState } from './BrowseEmptyState';

const folderColumns = { xs: 'repeat(2, minmax(0, 1fr))', md: 'repeat(auto-fill, minmax(210px, 1fr))' };
const fileColumns = { xs: 'repeat(2, minmax(0, 1fr))', md: 'repeat(auto-fill, minmax(172px, 1fr))' };

interface BrowseListingProps {
  view: ViewMode;
  folderOpenMode: FolderOpenMode;
  touchPointer: boolean;
  entries: Entry[];
  path: string;
  space: Space;
  selected: Set<string>;
  loading: boolean;
  loadingMore: boolean;
  error?: string;
  privateSpace: boolean;
  cursor: string | null;
  displayLimit: number;
  matchedCount: number;
  publicPartial: boolean;
  filtered: boolean;
  atRoot: boolean;
  hasRootMount: boolean;
  canUpload: boolean;
  canManageStorage: boolean;
  readme: ReactNode;
  onOpen: (entry: Entry) => void;
  onSelect: (key: string) => void;
  onToggleSelect: (key: string) => void;
  onOpenMenu: (entry: Entry, anchorEl: HTMLElement) => void;
  onContextMenu: (entry: Entry, position: { top: number; left: number }) => void;
  onClearFilters: () => void;
  onLoadMore: () => void;
}

/** Directory contents: skeleton, empty state, list rows or grouped grid, paging, and README slot. */
export default function BrowseListing({
  view,
  folderOpenMode,
  touchPointer,
  entries,
  path,
  space,
  selected,
  loading,
  loadingMore,
  error,
  privateSpace,
  cursor,
  displayLimit,
  matchedCount,
  publicPartial,
  filtered,
  atRoot,
  hasRootMount,
  canUpload,
  canManageStorage,
  readme,
  onOpen,
  onSelect,
  onToggleSelect,
  onOpenMenu,
  onContextMenu,
  onClearFilters,
  onLoadMore,
}: BrowseListingProps) {
  const folders = entries.filter((entry) => entry.type === 'folder');
  const files = entries.filter((entry) => entry.type === 'file');
  const showMore = privateSpace ? Boolean(cursor) : matchedCount > displayLimit;

  const card = (entry: Entry, cardView: ViewMode) => (
    <FileCard
      key={entryKey(entry)}
      entry={entry}
      path={path}
      space={space}
      view={cardView}
      folderOpenMode={folderOpenMode}
      selected={selected.has(entryKey(entry))}
      selectionMode={selected.size > 0}
      touchSelection={touchPointer}
      onOpen={() => onOpen(entry)}
      onSelect={() => onSelect(entryKey(entry))}
      onToggleSelect={() => onToggleSelect(entryKey(entry))}
      onOpenMenu={(anchorEl) => onOpenMenu(entry, anchorEl)}
      onContextMenu={(position) => onContextMenu(entry, position)}
    />
  );

  return (
    <>
      {loading ? (
        <Box
          aria-hidden="true"
          sx={{
            display: 'grid',
            gap: 1.5,
            gridTemplateColumns: view === 'grid' ? fileColumns : '1fr',
          }}
        >
          {Array.from({ length: view === 'grid' ? 8 : 5 }).map((_, index) => (
            <Skeleton
              key={index}
              variant="rounded"
              height={view === 'grid' ? 182 : 52}
              sx={{
                borderRadius: view === 'grid' ? mdRadius.tile : mdRadius.control,
                bgcolor: 'var(--md-sys-color-surface-container-high)',
              }}
            />
          ))}
        </Box>
      ) : error ? null : entries.length === 0 ? (
        <BrowseEmptyState
          publicPartial={publicPartial}
          filtered={filtered}
          atRoot={atRoot}
          hasRootMount={hasRootMount}
          canUpload={canUpload}
          canManageStorage={canManageStorage}
          onClearFilters={onClearFilters}
        />
      ) : view === 'list' ? (
        <Box>
          <Box
            sx={{
              display: { xs: 'none', lg: 'grid' },
              gridTemplateColumns: '1fr 156px 104px 40px',
              gap: 1.5,
              px: 1.25,
              py: 1,
              color: 'text.secondary',
              typography: 'subtitle2',
              borderRadius: mdRadius.badge,
              bgcolor: mdSurface.card,
              mb: 0.5,
            }}
          >
            <Box component="span">名称</Box>
            <Box component="span">修改时间</Box>
            <Box component="span">大小</Box>
            <Box component="span" />
          </Box>
          <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.25 }}>{entries.map((entry) => card(entry, 'list'))}</Box>
        </Box>
      ) : (
        <Box sx={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
          {folders.length > 0 && (
            <Box component="section" aria-labelledby="folders-title">
              <Typography
                component="h2"
                variant="overline"
                id="folders-title"
                sx={{ display: 'block', mb: 1.25, color: 'var(--md-sys-color-on-surface-variant)' }}
              >
                文件夹
              </Typography>
              <Box sx={{ display: 'grid', gridTemplateColumns: folderColumns, gap: 1.5 }}>
                {folders.map((entry) => card(entry, 'grid'))}
              </Box>
            </Box>
          )}

          {files.length > 0 && (
            <Box component="section" aria-labelledby="files-title">
              <Typography
                component="h2"
                variant="overline"
                id="files-title"
                sx={{ display: 'block', mb: 1.25, color: 'var(--md-sys-color-on-surface-variant)' }}
              >
                文件
              </Typography>
              <Box sx={{ display: 'grid', gridTemplateColumns: fileColumns, gap: 1.5 }}>{files.map((entry) => card(entry, 'grid'))}</Box>
            </Box>
          )}
        </Box>
      )}

      {showMore && (
        <Box sx={{ display: 'grid', placeItems: 'center', py: 3.5 }}>
          <Button variant="outlined" disabled={loadingMore} onClick={onLoadMore}>
            {loadingMore ? '正在加载…' : '加载更多'}
          </Button>
        </Box>
      )}

      {readme}
    </>
  );
}
