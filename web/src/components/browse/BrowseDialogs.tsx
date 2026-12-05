import {
  Alert,
  Box,
  Button,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  MenuItem,
  Stack,
  TextField,
} from '@mui/material';
import { useId, useState } from 'react';
import { TRASH_RETENTION_DAYS } from '../../../../shared/api';
import type { BrowseOptions, FilterKey, FolderPlacement, SortKey, SortOrder } from '../../../../shared/browse';
import { entryKey } from '../../browse-directory';
import type { Entry, Space } from '../../types';
import ConfirmDialog from '../ui/ConfirmDialog';
import { FOLDER_PLACEMENT_LABELS, SORT_KEYS, SORT_LABELS } from './BrowseSortMenu';
import { BROWSE_FILTERS } from './BrowseToolbar';

export function BrowseOptionsDialog({
  options,
  onClose,
  onApply,
}: {
  options: BrowseOptions;
  onClose: () => void;
  onApply: (options: BrowseOptions) => void;
}) {
  const titleId = useId();
  const [draft, setDraft] = useState(options);
  return (
    <Dialog open fullWidth maxWidth="xs" onClose={onClose} aria-labelledby={titleId}>
      <DialogTitle id={titleId}>筛选与排序</DialogTitle>
      <DialogContent sx={{ display: 'grid', gap: 2, '&&': { pt: 1 } }}>
        <TextField
          select
          fullWidth
          label="文件类型"
          value={draft.filter}
          onChange={(event) => setDraft({ ...draft, filter: event.target.value as FilterKey })}
        >
          {BROWSE_FILTERS.map(({ key, label }) => (
            <MenuItem key={key} value={key}>
              {label}
            </MenuItem>
          ))}
        </TextField>
        <Box sx={{ display: 'flex', gap: 1.5 }}>
          <TextField
            select
            fullWidth
            label="排序字段"
            value={draft.sort}
            onChange={(event) => setDraft({ ...draft, sort: event.target.value as SortKey })}
          >
            {SORT_KEYS.map((key) => (
              <MenuItem key={key} value={key}>
                {SORT_LABELS[key]}
              </MenuItem>
            ))}
          </TextField>
          <TextField
            select
            fullWidth
            label="排序方向"
            value={draft.order}
            onChange={(event) => setDraft({ ...draft, order: event.target.value as SortOrder })}
          >
            <MenuItem value="asc">升序</MenuItem>
            <MenuItem value="desc">降序</MenuItem>
          </TextField>
        </Box>
        {draft.folders && (
          <TextField
            select
            fullWidth
            label="文件夹顺序"
            value={draft.folders}
            onChange={(event) => setDraft({ ...draft, folders: event.target.value as FolderPlacement })}
          >
            <MenuItem value="first">{FOLDER_PLACEMENT_LABELS.first}</MenuItem>
            <MenuItem value="mixed">{FOLDER_PLACEMENT_LABELS.mixed}</MenuItem>
          </TextField>
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>取消</Button>
        <Button variant="contained" onClick={() => onApply(draft)}>
          应用
        </Button>
      </DialogActions>
    </Dialog>
  );
}

export function MkdirDialog({
  open,
  value,
  creating,
  error,
  onChange,
  onClose,
  onCreate,
}: {
  open: boolean;
  value: string;
  creating: boolean;
  /** Message from the last failed create attempt, shown inside the form. */
  error?: string | null;
  onChange: (value: string) => void;
  onClose: () => void;
  onCreate: () => void;
}) {
  const titleId = useId();
  return (
    <Dialog
      open={open}
      onClose={() => !creating && onClose()}
      fullWidth
      maxWidth="xs"
      aria-labelledby={titleId}
      slotProps={{ paper: { 'aria-busy': creating } }}
    >
      <DialogTitle id={titleId}>新建文件夹</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ pt: 1 }}>
          <TextField
            autoFocus
            fullWidth
            label="文件夹名称"
            value={value}
            onChange={(event) => onChange(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !event.nativeEvent.isComposing && !creating) onCreate();
            }}
            error={Boolean(error)}
            helperText={error ?? undefined}
            slotProps={error ? { htmlInput: { 'aria-invalid': true } } : undefined}
          />
          {error && <Alert severity="error">{error}</Alert>}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={creating}>
          取消
        </Button>
        <Button variant="contained" onClick={onCreate} disabled={creating || !value.trim()}>
          {creating && <CircularProgress size={16} color="inherit" aria-label="正在创建文件夹" />}
          创建
        </Button>
      </DialogActions>
    </Dialog>
  );
}

export function DeleteConfirmDialog({
  space,
  entries,
  deleting,
  onClose,
  onConfirm,
}: {
  space: Space;
  entries: Entry[] | null;
  deleting: boolean;
  onClose: () => void;
  onConfirm: () => void;
}) {
  const count = entries?.length ?? 0;
  const title = count > 1 ? `删除 ${count} 项` : entries?.[0]?.type === 'folder' ? '删除文件夹' : '删除文件';
  const hasFolder = entries?.some((entry) => entry.type === 'folder') ?? false;
  const goesToTrash = space === 'private' && entries?.some((entry) => entry.type === 'file');
  const description = (
    <>
      {count > 1 ? `确定要删除所选的 ${count} 项吗？` : `确定要删除「${entries?.[0]?.name ?? ''}」吗？`}
      {goesToTrash ? ` 文件将在回收站保留 ${TRASH_RETENTION_DAYS} 天，现有分享链接会被撤销。` : ' 此操作不可恢复。'}
      {hasFolder && ' 文件夹必须为空，删除时会直接移除。'}
    </>
  );

  return (
    <ConfirmDialog
      open={count > 0}
      title={title}
      description={description}
      confirmLabel={goesToTrash && !hasFolder ? '移入回收站' : '删除'}
      danger
      busy={deleting}
      onClose={onClose}
      onConfirm={onConfirm}
    >
      {entries && entries.length > 1 && (
        <Box sx={{ mt: 1.5, maxHeight: 160, overflowY: 'auto', typography: 'body2', color: 'text.secondary' }}>
          {entries.map((entry) => (
            <Box key={entryKey(entry)} sx={{ overflowWrap: 'anywhere', py: 0.25 }}>
              {entry.name}
            </Box>
          ))}
        </Box>
      )}
    </ConfirmDialog>
  );
}
