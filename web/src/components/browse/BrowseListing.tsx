import ArrowDownwardRoundedIcon from '@mui/icons-material/ArrowDownwardRounded';
import { Box, Button, Skeleton, Table, TableBody, TableCell, TableHead, TableRow, TableSortLabel, Typography } from '@mui/material';
import type { ReactNode } from 'react';
import type { FolderPlacement, SortKey, SortOrder } from '../../../../shared/browse';
import { entryKey } from '../../browse-directory';
import { mdRadius, mdSurface } from '../../theme';
import type { Entry, FolderOpenMode, Space } from '../../types';
import FileCard, { type ViewMode } from '../FileCard';
import { BrowseEmptyState } from './BrowseEmptyState';
import BrowseSortMenu, { SORT_LABELS } from './BrowseSortMenu';

const folderColumns = { xs: 'repeat(2, minmax(0, 1fr))', md: 'repeat(auto-fill, minmax(210px, 1fr))' };
const fileColumns = { xs: 'repeat(2, minmax(0, 1fr))', md: 'repeat(auto-fill, minmax(172px, 1fr))' };
const listColumns = [
  { key: 'name' },
  { key: 'modified', className: 'browse-list-date' },
  { key: 'size', className: 'browse-list-size' },
] as const;

interface BrowseListingProps {
  view: ViewMode;
  sort: SortKey;
  order: SortOrder;
  folderPlacement: FolderPlacement;
  folderOpenMode: FolderOpenMode;
  touchSelectionMode: boolean;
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
  onToggleSelect: (key: string, touch?: boolean) => void;
  onSelectRange: (key: string, additive: boolean) => void;
  onOpenMenu: (entry: Entry, anchorEl: HTMLElement) => void;
  onContextMenu: (entry: Entry, position: { top: number; left: number }) => void;
  onClearFilters: () => void;
  onSortChange: (sort: SortKey) => void;
  onOrderChange: (order: SortOrder) => void;
  onFolderPlacementChange: (folders: FolderPlacement) => void;
  onLoadMore: () => void;
}

/** Directory contents: skeleton, empty state, list rows or grouped grid, paging, and README slot. */
export default function BrowseListing({
  view,
  sort,
  order,
  folderPlacement,
  folderOpenMode,
  touchSelectionMode,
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
  onSelectRange,
  onOpenMenu,
  onContextMenu,
  onClearFilters,
  onSortChange,
  onOrderChange,
  onFolderPlacementChange,
  onLoadMore,
}: BrowseListingProps) {
  const folders = view === 'grid' ? entries.filter((entry) => entry.type === 'folder') : [];
  const files = view === 'grid' ? entries.filter((entry) => entry.type === 'file') : [];
  const showMore = privateSpace ? Boolean(cursor) : matchedCount > displayLimit;

  const card = (entry: Entry) => (
    <FileCard
      key={entryKey(entry)}
      entry={entry}
      path={path}
      space={space}
      view={view}
      folderOpenMode={folderOpenMode}
      selected={selected.has(entryKey(entry))}
      touchSelectionMode={touchSelectionMode}
      onOpen={() => onOpen(entry)}
      onSelect={() => onSelect(entryKey(entry))}
      onToggleSelect={(touch) => onToggleSelect(entryKey(entry), touch)}
      onSelectRange={(additive) => onSelectRange(entryKey(entry), additive)}
      onOpenMenu={(anchorEl) => onOpenMenu(entry, anchorEl)}
      onContextMenu={(position) => onContextMenu(entry, position)}
    />
  );

  return (
    <>
      {view === 'list' && (loading || (!error && entries.length > 0)) ? (
        <Box sx={{ containerType: 'inline-size', overflow: 'hidden', borderRadius: mdRadius.control }}>
          <Table
            aria-label="文件列表"
            aria-busy={loading || loadingMore}
            size="small"
            sx={{
              tableLayout: 'fixed',
              '& .MuiTableCell-root': {
                py: 0,
                px: 1.5,
                borderBottom: '1px solid var(--md-sys-color-outline-variant)',
              },
              '& .MuiTableCell-head': { height: 44, px: 0, bgcolor: mdSurface.card, typography: 'subtitle2', color: 'text.secondary' },
              '& .browse-list-date, & .browse-list-size': { display: 'none' },
              '& .browse-list-actions': { width: { xs: 52, md: 92 }, px: 0 },
              '@container (min-width: 560px)': {
                '& .browse-list-date': { display: 'table-cell', width: 168 },
                '& .browse-list-size': { display: 'table-cell', width: 120 },
                '& .browse-list-subtitle': { display: 'none' },
              },
            }}
          >
            <TableHead>
              <TableRow>
                {listColumns.map(({ key, ...column }) => (
                  <TableCell key={key} {...column} sortDirection={sort === key ? order : false}>
                    <TableSortLabel
                      active={sort === key}
                      direction={sort === key ? order : 'asc'}
                      hideSortIcon
                      IconComponent={ArrowDownwardRoundedIcon}
                      onClick={() => onSortChange(key)}
                      sx={{
                        width: '100%',
                        minHeight: 44,
                        px: 1.5,
                        '@media (hover: hover)': { '&:hover': { bgcolor: 'action.hover' } },
                        '&.Mui-active .MuiTableSortLabel-icon': {
                          ml: 0.5,
                          mr: 0,
                          color: 'var(--md-sys-color-on-primary-container)',
                          bgcolor: 'var(--md-sys-color-primary-container)',
                          borderRadius: mdRadius.pill,
                          p: '2px',
                          fontSize: 20, // 16px glyph plus two pixels of padding per side.
                        },
                        '&.Mui-focusVisible': { outline: '2px solid var(--md-sys-color-primary)', outlineOffset: -2 },
                      }}
                    >
                      {SORT_LABELS[key]}
                    </TableSortLabel>
                  </TableCell>
                ))}
                <TableCell className="browse-list-actions" aria-label="操作" align="right">
                  <Box sx={{ display: { xs: 'none', md: 'block' } }}>
                    <BrowseSortMenu
                      sort={sort}
                      order={order}
                      folders={{ value: folderPlacement, onChange: onFolderPlacementChange }}
                      onSortChange={onSortChange}
                      onOrderChange={onOrderChange}
                    />
                  </Box>
                </TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {loading
                ? Array.from({ length: 5 }, (_, index) => (
                    <TableRow key={index} aria-hidden="true">
                      <TableCell colSpan={4} sx={{ height: 48 }}>
                        <Skeleton width="min(45%, 240px)" />
                      </TableCell>
                    </TableRow>
                  ))
                : entries.map(card)}
            </TableBody>
          </Table>
        </Box>
      ) : loading ? (
        <Box
          aria-hidden="true"
          sx={{
            display: 'grid',
            gap: 1.5,
            gridTemplateColumns: fileColumns,
          }}
        >
          {Array.from({ length: 8 }).map((_, index) => (
            <Skeleton
              key={index}
              variant="rounded"
              height={182}
              sx={{
                borderRadius: mdRadius.tile,
                bgcolor: mdSurface.elevated,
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
      ) : (
        <Box sx={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
          {folders.length > 0 && (
            <Box component="section" aria-labelledby="folders-title">
              <Typography
                component="h2"
                variant="subtitle2"
                id="folders-title"
                sx={{ display: 'block', mb: 1.5, color: 'var(--md-sys-color-on-surface-variant)' }}
              >
                文件夹
              </Typography>
              <Box sx={{ display: 'grid', gridTemplateColumns: folderColumns, gap: 1.5 }}>{folders.map(card)}</Box>
            </Box>
          )}

          {files.length > 0 && (
            <Box component="section" aria-labelledby="files-title">
              <Typography
                component="h2"
                variant="subtitle2"
                id="files-title"
                sx={{ display: 'block', mb: 1.5, color: 'var(--md-sys-color-on-surface-variant)' }}
              >
                文件
              </Typography>
              <Box sx={{ display: 'grid', gridTemplateColumns: fileColumns, gap: 1.5 }}>{files.map(card)}</Box>
            </Box>
          )}
        </Box>
      )}

      {showMore && (
        <Box sx={{ display: 'grid', placeItems: 'center', py: 3.5 }} role="status" aria-live="polite">
          <Button
            variant="outlined"
            disabled={loadingMore}
            aria-busy={loadingMore}
            onClick={onLoadMore}
            sx={{ minHeight: { xs: 44, sm: 40 }, px: 3 }}
          >
            {loadingMore ? '正在加载…' : '加载更多'}
          </Button>
        </Box>
      )}

      {readme}
    </>
  );
}
