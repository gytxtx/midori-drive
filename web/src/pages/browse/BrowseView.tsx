import { Alert, Box, Button, Typography, useMediaQuery } from '@mui/material';
import type { ReactNode } from 'react';
import type { FilterKey } from '../../../../shared/browse';
import { entryKey } from '../../browse-directory';
import Breadcrumbs from '../../components/Breadcrumbs';
import { BrowseOptionsDialog } from '../../components/browse/BrowseDialogs';
import BrowseListing from '../../components/browse/BrowseListing';
import BrowseOverlays from '../../components/browse/BrowseOverlays';
import BrowseSidePanel from '../../components/browse/BrowseSidePanel';
import BrowseSummary from '../../components/browse/BrowseSummary';
import BrowseToolbar from '../../components/browse/BrowseToolbar';
import DragDropOverlay from '../../components/browse/DragDropOverlay';
import SelectionBar from '../../components/browse/SelectionBar';
import FavoriteFolderButton from '../../components/FavoriteFolderButton';
import ErrorAlert from '../../components/ui/ErrorAlert';
import { mdPageBottomOffset, mdRadius, mdSafeArea, mdSurface, mdTouchSelectionClearance } from '../../theme';
import type { Entry, FileEntry, Space, Stats } from '../../types';
import { MAX_BULK_ACTIONS } from './limits';
import type { useBrowseActions } from './useBrowseActions';
import type { useBrowseDialogs } from './useBrowseDialogs';
import type { useBrowsePreferences } from './useBrowsePreferences';
import type { useBrowseSelection } from './useBrowseSelection';
import type { useDragDropUpload } from './useDragDropUpload';

type RootMount = { writable: boolean; namedMounts: string[] };

export interface BrowseViewProps {
  space: Space;
  path: string;
  accountId?: string;
  privateSpace: boolean;
  atRoot: boolean;
  stackedInfo: boolean;
  foreign: boolean;
  ownerName: string;
  folderName: string;
  query: string;
  canShare: boolean;
  canPublish: boolean;
  canUseShortcuts: boolean;
  canManage: boolean;
  canUpload: boolean;
  canManageStorage: boolean;
  stats: Stats | null;
  entries: Entry[];
  cursor: string | null;
  rootMount?: RootMount;
  error?: string;
  loading: boolean;
  loadingMore: boolean;
  displayed: Entry[];
  matchedCount: number;
  folderCount: number;
  fileCount: number;
  previewFiles: FileEntry[];
  readme: ReactNode;
  filter: FilterKey;
  setFilter: (value: FilterKey) => void;
  preferences: ReturnType<typeof useBrowsePreferences>;
  displayLimit: number;
  selection: ReturnType<typeof useBrowseSelection>;
  dialogs: ReturnType<typeof useBrowseDialogs>;
  actions: ReturnType<typeof useBrowseActions>;
  drag: ReturnType<typeof useDragDropUpload>;
  openFilePicker: (target: { space: Space; path: string; accountId?: string }) => void;
  openFolderPicker: (target: { space: Space; path: string; accountId?: string }) => void;
  isMountEntry: (entry: Entry) => boolean;
  onShowMore: () => void;
  onExitForeign: () => void;
}

/** Presentational browse layout; all directory scope, permissions, and routing stay in BrowsePage. */
export default function BrowseView({
  space,
  path,
  accountId,
  privateSpace,
  atRoot,
  stackedInfo,
  foreign,
  ownerName,
  folderName,
  query,
  canShare,
  canPublish,
  canUseShortcuts,
  canManage,
  canUpload,
  canManageStorage,
  stats,
  entries,
  cursor,
  rootMount,
  error,
  loading,
  loadingMore,
  displayed,
  matchedCount,
  folderCount,
  fileCount,
  previewFiles,
  readme,
  filter,
  setFilter,
  preferences,
  displayLimit,
  selection,
  dialogs,
  actions,
  drag,
  openFilePicker,
  openFolderPicker,
  isMountEntry,
  onShowMore,
  onExitForeign,
}: BrowseViewProps) {
  const { sort, order, folders, view, folderOpenMode, setOrder, setSort, setFolders, setView, setFolderOpenMode } = preferences;
  const { selected, selectedEntries, allDisplayedSelected, clearSelection, toggleSelectAll } = selection;
  const touchPointer = useMediaQuery('(pointer: coarse)', { noSsr: true });
  // Single touch criterion: the selection exists and was built by touch (see `useBrowseSelection`).
  const touchSelectionMode = selection.touch;
  const stickySelection = touchSelectionMode;
  const filtered = filter !== 'all';
  const publicPartial = !privateSpace && cursor !== null;
  const previewIndex = dialogs.preview ? previewFiles.findIndex((file) => file.name === dialogs.preview?.name) : -1;
  const adjacentPreview =
    previewIndex < 0
      ? undefined
      : {
          previous: previewIndex > 0 ? () => dialogs.openPreview(previewFiles[previewIndex - 1]) : undefined,
          next: previewIndex + 1 < previewFiles.length ? () => dialogs.openPreview(previewFiles[previewIndex + 1]) : undefined,
        };
  const canMoveEntry = (entry: Entry) =>
    privateSpace && canManage && (entry.type === 'folder' ? !isMountEntry(entry) : Boolean(entry.version));
  const canMoveSelection =
    selectedEntries.length > 0 &&
    selectedEntries.length <= MAX_BULK_ACTIONS &&
    selectedEntries.every((entry) => (selectedEntries.length === 1 || entry.type === 'file') && canMoveEntry(entry));
  const canDeleteSelection = canManage && selectedEntries.length > 0 && selectedEntries.every((entry) => !isMountEntry(entry));
  const hasSelection = selectedEntries.length > 0;

  /**
   * Deletion sends one request per entry, so an oversized selection is refused up front with the
   * same limit the move action uses instead of opening a dialog that would fan out hundreds of
   * concurrent `DELETE`s at `DRIVE_STATE`.
   */
  const requestDelete = (items: Entry[]) => {
    if (items.length > MAX_BULK_ACTIONS) {
      dialogs.setSnack({ message: `一次最多删除 ${MAX_BULK_ACTIONS} 项，请分批删除。`, severity: 'error' });
      return;
    }
    dialogs.openDelete(path, items);
  };
  const summary = (
    <BrowseSummary
      error={error}
      loading={loading}
      filtered={filtered}
      displayedCount={displayed.length}
      matchedCount={matchedCount}
      folderCount={folderCount}
      fileCount={fileCount}
      cursor={cursor}
      stats={stats}
    />
  );
  const selectionBar = (
    <SelectionBar
      selectedEntries={selectedEntries}
      allSelected={allDisplayedSelected}
      canMove={canMoveSelection}
      canDelete={canDeleteSelection}
      sticky={stickySelection}
      onClear={clearSelection}
      onToggleSelectAll={toggleSelectAll}
      onOpen={actions.openEntry}
      onDownload={actions.downloadEntry}
      onInfo={dialogs.openInfo}
      onMove={() => dialogs.openMove(selectedEntries)}
      onDelete={() => requestDelete(selectedEntries)}
    />
  );

  return (
    <Box
      sx={{
        px: { xs: 0, md: 3 },
        pt: { xs: 0, md: 1.5 },
        pb: stickySelection
          ? {
              xs: `calc(${mdPageBottomOffset} + ${mdTouchSelectionClearance.xs})`,
              sm: `calc(${mdPageBottomOffset} + ${mdTouchSelectionClearance.sm})`,
              md: `calc(24px + ${mdTouchSelectionClearance.sm})`,
            }
          : { xs: mdPageBottomOffset, md: 2.5 },
      }}
    >
      <Box sx={{ display: 'flex', alignItems: 'flex-start', gap: 2 }}>
        <Box
          component="section"
          aria-label="文件浏览"
          onDragEnter={drag.handleDragEnter}
          onDragOver={drag.handleDragOver}
          onDragLeave={drag.handleDragLeave}
          onDrop={drag.handleDrop}
          sx={{
            position: 'relative',
            flex: 1,
            minWidth: 0,
            bgcolor: mdSurface.pane,
            borderRadius: { xs: 0, md: mdRadius.panel },
            p: { xs: 2, sm: 3 },
            pl: { xs: `max(16px, ${mdSafeArea.left})`, sm: `max(24px, ${mdSafeArea.left})` },
            pr: { xs: `max(16px, ${mdSafeArea.right})`, sm: `max(24px, ${mdSafeArea.right})` },
            minHeight: { xs: 'calc(100dvh - 148px)', md: 'calc(100dvh - 96px)' },
          }}
        >
          <DragDropOverlay active={drag.draggingOver} targetLabel={folderName} />

          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5, flexWrap: 'wrap' }}>
            <Typography component="h1" className="visually-hidden">
              {folderName}
            </Typography>
            <Breadcrumbs path={path} space={space} accountId={accountId} />
            {canUseShortcuts && (
              <FavoriteFolderButton space={space} path={path} onError={(message) => dialogs.setSnack({ message, severity: 'error' })} />
            )}
          </Box>

          {foreign && (
            <Alert
              severity="info"
              sx={{ mt: 1.5, alignItems: 'center' }}
              action={
                <Button color="inherit" size="small" onClick={onExitForeign}>
                  返回我的空间
                </Button>
              }
            >
              正在查看 <strong>{ownerName || accountId}</strong> 的空间，文件操作会作用于该账号。
            </Alert>
          )}

          {/* Mouse selection shares the summary area so the folder stays under the pointer for the second click. */}
          <Box sx={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', alignItems: 'center', minHeight: 48, mb: 1 }}>
            <Box sx={{ gridArea: '1 / 1', visibility: hasSelection && !stickySelection ? 'hidden' : 'visible' }}>{summary}</Box>
            {hasSelection && !stickySelection && <Box sx={{ gridArea: '1 / 1' }}>{selectionBar}</Box>}
          </Box>

          {publicPartial && (
            <Alert
              severity="info"
              role="status"
              sx={{ mb: 2, alignItems: 'center' }}
              action={
                <Button
                  color="inherit"
                  size="small"
                  sx={{ whiteSpace: 'nowrap' }}
                  disabled={loadingMore}
                  onClick={() => void actions.advanceDirectory()}
                >
                  {loadingMore ? '正在扫描…' : '继续扫描'}
                </Button>
              }
            >
              已扫描 {entries.length} 项，还有更多。排序和筛选作用于已扫描的范围。
            </Alert>
          )}

          {!error && (
            <BrowseToolbar
              filter={filter}
              sort={sort}
              order={order}
              showSort={view === 'grid' || (!loading && displayed.length === 0)}
              view={view}
              folderOpenMode={folderOpenMode}
              infoOpen={dialogs.infoOpen}
              canUpload={canUpload}
              canManage={canManage}
              onFilterChange={setFilter}
              onSortChange={actions.chooseSort}
              onOrderChange={setOrder}
              onViewChange={setView}
              onFolderOpenModeChange={setFolderOpenMode}
              onToggleInfo={dialogs.toggleInfo}
              onRefresh={actions.reload}
              onOpenMobileOptions={dialogs.openMobileOptions}
              onUploadFiles={() => openFilePicker({ space, path, accountId })}
              onUploadFolder={() => openFolderPicker({ space, path, accountId })}
              onOpenMkdir={dialogs.openMkdir}
            />
          )}

          {stickySelection && selectionBar}

          <Box className="visually-hidden" role="status" aria-live="polite">
            {query.trim() && !loading && !error ? `找到 ${displayed.length} 项` : ''}
          </Box>

          {error && (
            <ErrorAlert sx={{ mb: 2 }} onRetry={actions.reload}>
              {error}
            </ErrorAlert>
          )}

          <BrowseListing
            view={view}
            sort={sort}
            order={order}
            folderPlacement={folders}
            folderOpenMode={folderOpenMode}
            touchSelectionMode={touchSelectionMode}
            entries={displayed}
            path={path}
            space={space}
            selected={selected}
            loading={loading}
            loadingMore={loadingMore}
            error={error}
            privateSpace={privateSpace}
            cursor={cursor}
            displayLimit={displayLimit}
            matchedCount={matchedCount}
            publicPartial={publicPartial}
            filtered={filtered}
            atRoot={atRoot}
            hasRootMount={Boolean(rootMount)}
            canUpload={canUpload}
            canManageStorage={canManageStorage}
            readme={readme}
            onOpen={actions.openEntry}
            onSelect={selection.selectOnly}
            onToggleSelect={selection.toggleSelect}
            onSelectRange={selection.selectRange}
            onOpenMenu={(entry, anchorEl) => dialogs.openContextMenu({ entry, anchorEl })}
            onContextMenu={(entry, position) => dialogs.openContextMenu({ entry, position })}
            onClearFilters={actions.clearFilters}
            onSortChange={actions.chooseSort}
            onOrderChange={setOrder}
            onFolderPlacementChange={setFolders}
            onLoadMore={onShowMore}
          />

          {dialogs.mobileOptionsOpen && (
            <BrowseOptionsDialog
              options={{ sort, order, filter, ...(view === 'list' && { folders }) }}
              onClose={dialogs.closeMobileOptions}
              onApply={(options) => {
                setSort(options.sort);
                setOrder(options.order);
                if (options.folders) setFolders(options.folders);
                setFilter(options.filter);
                dialogs.closeMobileOptions();
              }}
            />
          )}
        </Box>

        <BrowseSidePanel
          open={dialogs.infoOpen}
          stacked={stackedInfo}
          folderName={folderName}
          path={path}
          space={space}
          stats={stats}
          folderCount={folderCount}
          fileCount={fileCount}
          selected={selectedEntries}
          admin={canDeleteSelection}
          onClose={dialogs.closeInfo}
          onOpen={(entry) => {
            dialogs.closeInfo();
            actions.openEntry(entry);
          }}
          onDelete={(items) => {
            dialogs.closeInfo();
            requestDelete(items);
          }}
          onCopyLink={(entry) => void actions.copyLink(entry)}
          onShare={canShare ? actions.shareEntry : undefined}
          onPublish={canPublish ? actions.publishFile : undefined}
        />
      </Box>

      <BrowseOverlays
        space={space}
        path={path}
        privateSpace={privateSpace}
        canManage={canManage}
        canShare={canShare}
        canPublish={canPublish}
        contextMenu={dialogs.contextMenu}
        selected={selected}
        contextMenuCanDelete={Boolean(dialogs.contextMenu && canManage && !isMountEntry(dialogs.contextMenu.entry))}
        contextMenuCanShare={Boolean(canShare && dialogs.contextMenu && !isMountEntry(dialogs.contextMenu.entry))}
        contextMenuCanPublish={Boolean(canPublish && dialogs.contextMenu?.entry.type === 'file')}
        contextMenuCanMove={Boolean(dialogs.contextMenu && canMoveEntry(dialogs.contextMenu.entry))}
        preview={dialogs.preview}
        adjacentPreview={adjacentPreview}
        shareTarget={dialogs.shareTarget}
        publishTarget={dialogs.publishTarget}
        moveEntries={dialogs.moveEntries}
        pendingDelete={dialogs.pendingDelete?.entries ?? null}
        deleting={dialogs.deleting}
        mkdirOpen={dialogs.mkdirOpen}
        folderNameInput={dialogs.folderNameInput}
        mkdirError={dialogs.mkdirError}
        creating={dialogs.creating}
        snack={dialogs.snack}
        onCloseContextMenu={dialogs.closeContextMenu}
        onOpen={actions.openEntry}
        onDownload={actions.downloadEntry}
        onCopyLink={(entry) => void actions.copyLink(entry)}
        onShare={actions.shareEntry}
        onPublish={actions.publishFile}
        onMove={dialogs.openMove}
        onToggleSelect={(entry) => selection.toggleSelect(entryKey(entry), touchPointer)}
        onInfo={(entry) => {
          // Keep the existing touch/mouse selection mode while narrowing to the inspected entry.
          selection.replaceSelection([entryKey(entry)]);
          dialogs.openInfo();
        }}
        onDelete={(entry) => requestDelete([entry])}
        onClosePreview={dialogs.closePreview}
        onCloseShare={dialogs.closeShare}
        onClosePublish={dialogs.closePublish}
        onCloseMove={dialogs.closeMove}
        onMoved={() => {
          dialogs.closeMove();
          clearSelection();
          dialogs.setSnack({ message: '位置已更新', severity: 'success' });
          actions.reload();
        }}
        onPublishQueued={() => {
          dialogs.closePublish();
          dialogs.setSnack({ message: '文件已加入发布队列', severity: 'success', queued: true });
        }}
        onCloseMkdir={dialogs.closeMkdir}
        onFolderNameChange={dialogs.setFolderNameInput}
        onCreateFolder={() => void actions.createFolder()}
        onCloseDelete={dialogs.closeDelete}
        onConfirmDelete={() => void actions.confirmDelete()}
        onCloseSnack={dialogs.closeSnack}
      />
    </Box>
  );
}
