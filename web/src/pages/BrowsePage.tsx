import { useMediaQuery, useTheme } from '@mui/material';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { compareEntries, type FilterKey, matchesFilter } from '../../../shared/browse';
import { AccountScopeContext } from '../account-scope';
import { adminApi } from '../api';
import { useBrowseDirectory } from '../browse-directory';
import DirectorySearch from '../components/DirectorySearch';
import ReadmePanel from '../components/ReadmePanel';
import { useCopyToClipboard } from '../hooks/useCopyToClipboard';
import { hasPermission, useSession } from '../session';
import type { Entry, FileEntry, Space } from '../types';
import { useUploadQueue } from '../upload-queue';
import { driveApi, withAccount } from '../util';
import BrowseView from './browse/BrowseView';
import { useBrowseActions } from './browse/useBrowseActions';
import { useBrowseDialogs } from './browse/useBrowseDialogs';
import { useBrowsePreferences } from './browse/useBrowsePreferences';
import { useBrowseSelection } from './browse/useBrowseSelection';
import { useBrowseStats } from './browse/useBrowseStats';
import { useDirectoryReadme } from './browse/useDirectoryReadme';
import { useDragDropUpload } from './browse/useDragDropUpload';

const DISPLAY_PAGE_SIZE = 120;

/** Main directory browser container: routing, permissions, upload context, and directory scope only. */
export default function BrowsePage({ space }: { space: Space }) {
  const params = useParams();
  const navigate = useNavigate();
  const theme = useTheme();
  const stackedInfo = useMediaQuery(theme.breakpoints.down('lg'));
  const { session } = useSession();
  const { enqueueFiles, openFilePicker, openFolderPicker, setActiveTarget } = useUploadQueue();
  const privateSpace = space === 'private';
  const [searchParams, setSearchParams] = useSearchParams();
  const requestedAccount = privateSpace ? (searchParams.get('account') ?? undefined) : undefined;
  const administrator = session.authenticated && session.role === 'administrator';
  // Members cannot browse another account: the server rejects every `?account=` request with 403.
  // Ignore the parameter for them (no request is sent, no error page is rendered) and drop it from
  // the URL below. Administrators keep the existing cross-account view unchanged.
  const accountId = administrator ? requestedAccount : undefined;
  const foreign = Boolean(administrator && session.id && accountId && accountId !== session.id);
  const atRoot = !(params['*'] ?? '').split('/').filter(Boolean).length;
  const canShare = privateSpace && !foreign && hasPermission(session, 'shares:manage');
  const canPublish = privateSpace && !foreign && hasPermission(session, 'publish:manage');
  const spaceLabel = privateSpace ? '我的空间' : '公开区';
  const [ownerName, setOwnerName] = useState('');

  useEffect(() => {
    if (!foreign || !accountId) {
      setOwnerName('');
      return;
    }
    let cancelled = false;
    adminApi
      .account(accountId)
      .then((account) => {
        if (!cancelled) setOwnerName(account.displayName || account.username);
      })
      .catch(() => {
        if (!cancelled) setOwnerName(accountId);
      });
    return () => {
      cancelled = true;
    };
  }, [accountId, foreign]);

  const path = useMemo(() => (params['*'] ?? '').split('/').filter(Boolean).join('/'), [params]);
  const folderName = path ? (path.split('/').pop() ?? spaceLabel) : spaceLabel;
  const query = searchParams.get('q') ?? '';
  const remoteSearch = query.trim();
  const searching = Boolean(remoteSearch);
  const setQuery = useCallback(
    (value: string) => {
      const next = new URLSearchParams(searchParams);
      if (value) next.set('q', value);
      else next.delete('q');
      setSearchParams(next, { replace: true });
    },
    [searchParams, setSearchParams],
  );

  // Drop a stale `?account=` for members so refreshes and shared links resolve to their own space.
  useEffect(() => {
    if (!requestedAccount || administrator) return;
    const next = new URLSearchParams(searchParams);
    next.delete('account');
    setSearchParams(next, { replace: true });
  }, [administrator, requestedAccount, searchParams, setSearchParams]);

  const { stats, reloadToken, reload } = useBrowseStats({ space, accountId, path, searching });
  const directoryScope = JSON.stringify([space, accountId, path]);
  const [filterState, setFilterState] = useState<{ scope: string; value: FilterKey }>();
  const filter = filterState?.scope === directoryScope ? filterState.value : 'all';
  const setFilter = (value: FilterKey) => setFilterState({ scope: directoryScope, value });
  const preferences = useBrowsePreferences();
  const { sort, order } = preferences;
  const folders = preferences.view === 'list' ? preferences.folders : 'first';
  const [displayLimit, setDisplayLimit] = useState(DISPLAY_PAGE_SIZE);

  const listParams = new URLSearchParams({
    path,
    browse: '1',
    ...(privateSpace && { sort, order, filter, ...(folders === 'mixed' && { folders }) }),
  });
  const listUrl = searching ? null : withAccount(`${driveApi(space, 'entries')}?${listParams}`, accountId);
  const { entries, cursor, rootMount, error, loading, loadingMore, loadMore } = useBrowseDirectory(listUrl, reloadToken);
  const directoryReady = !searching && !loading && !error;
  const canUseShortcuts = directoryReady && !foreign && hasPermission(session, 'shortcuts:manage');
  const writable = directoryReady && (!atRoot || rootMount?.writable === true);
  const canManage = writable && hasPermission(session, `${space}:manage`);
  const canUpload = writable && hasPermission(session, `${space}:upload`);
  const isMountEntry = (entry: Entry) => atRoot && entry.type === 'folder' && rootMount?.namedMounts.includes(entry.name) === true;

  const dialogs = useBrowseDialogs();
  const drag = useDragDropUpload({ canUpload, space, path, accountId, enqueueFiles, setSnack: dialogs.setSnack });
  const { copy } = useCopyToClipboard();

  const matched = useMemo(() => {
    if (privateSpace) return entries;
    const options = { filter, sort, order, folders };
    return entries.filter((entry) => matchesFilter(entry, filter)).sort((a, b) => compareEntries(a, b, options));
  }, [entries, filter, folders, order, privateSpace, sort]);
  const displayed = privateSpace ? matched : matched.slice(0, displayLimit);
  const previewFiles = useMemo(() => matched.filter((entry): entry is FileEntry => entry.type === 'file'), [matched]);
  const folderCount = entries.filter((entry) => entry.type === 'folder').length;
  const fileCount = entries.length - folderCount;
  const selection = useBrowseSelection({ scope: JSON.stringify([directoryScope, query, filter]), entries, displayed });

  // biome-ignore lint/correctness/useExhaustiveDependencies: reset only when the directory scope changes
  useEffect(() => {
    setFilterState(undefined);
    dialogs.reset();
    drag.dragDepthRef.current = 0;
    drag.setDraggingOver(false);
    window.scrollTo({ top: 0 });
  }, [directoryScope]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: paging intentionally resets on these listing inputs
  useEffect(() => {
    setDisplayLimit(DISPLAY_PAGE_SIZE);
  }, [directoryScope, filter, folders, sort, order, reloadToken]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: upload target registration intentionally follows these inputs only
  useEffect(() => {
    if (searching) {
      setActiveTarget(null);
      return;
    }
    setActiveTarget({
      space,
      path,
      accountId,
      canUpload,
      canManage,
      openMkdir: dialogs.openMkdir,
    });
    return () => setActiveTarget(null);
  }, [searching, space, path, accountId, canUpload, canManage, setActiveTarget]);

  const readme = useDirectoryReadme({
    space,
    accountId,
    path,
    entries,
    cursor,
    loading,
    searching,
    directoryScope,
    reloadToken,
  });

  const actions = useBrowseActions({
    space,
    accountId,
    path,
    navigate,
    setQuery,
    setFilter,
    sort,
    setSort: preferences.setSort,
    setOrder: preferences.setOrder,
    replaceSelection: selection.replaceSelection,
    copy,
    setSnack: dialogs.setSnack,
    reload,
    loadMore,
    loading,
    error,
    remoteSearch,
    canUseShortcuts,
    foreign,
    dialogs,
  });

  if (remoteSearch) {
    return (
      <AccountScopeContext.Provider value={accountId}>
        <DirectorySearch
          key={JSON.stringify([directoryScope, remoteSearch])}
          path={path}
          query={remoteSearch}
          space={space}
          accountId={accountId}
        />
      </AccountScopeContext.Provider>
    );
  }

  return (
    <AccountScopeContext.Provider value={accountId}>
      <BrowseView
        space={space}
        path={path}
        accountId={accountId}
        privateSpace={privateSpace}
        atRoot={atRoot}
        stackedInfo={stackedInfo}
        foreign={foreign}
        ownerName={ownerName}
        folderName={folderName}
        query={query}
        canShare={canShare}
        canPublish={canPublish}
        canUseShortcuts={canUseShortcuts}
        canManage={canManage}
        canUpload={canUpload}
        canManageStorage={hasPermission(session, 'storage:manage')}
        stats={stats}
        entries={entries}
        cursor={cursor}
        rootMount={rootMount}
        error={error}
        loading={loading}
        loadingMore={loadingMore}
        displayed={displayed}
        matchedCount={matched.length}
        folderCount={folderCount}
        fileCount={fileCount}
        previewFiles={previewFiles}
        readme={readme ? <ReadmePanel content={readme} title="目录说明（README.md）" /> : null}
        filter={filter}
        setFilter={setFilter}
        preferences={preferences}
        displayLimit={displayLimit}
        selection={selection}
        dialogs={dialogs}
        actions={actions}
        drag={drag}
        openFilePicker={openFilePicker}
        openFolderPicker={openFolderPicker}
        isMountEntry={isMountEntry}
        onShowMore={() => {
          if (privateSpace) void actions.advanceDirectory();
          else setDisplayLimit((limit) => limit + DISPLAY_PAGE_SIZE);
        }}
        onExitForeign={() => navigate('/private')}
      />
    </AccountScopeContext.Provider>
  );
}
