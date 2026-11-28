import FolderOpenRoundedIcon from '@mui/icons-material/FolderOpenRounded';
import { Button } from '@mui/material';
import { Link } from 'react-router-dom';
import EmptyState from '../ui/EmptyState';

/** Empty-directory placeholder with filter and storage-management actions. */
export function BrowseEmptyState({
  publicPartial,
  filtered,
  atRoot,
  hasRootMount,
  canUpload,
  canManageStorage,
  onClearFilters,
}: {
  publicPartial: boolean;
  filtered: boolean;
  atRoot: boolean;
  hasRootMount: boolean;
  canUpload: boolean;
  canManageStorage: boolean;
  onClearFilters: () => void;
}) {
  return (
    <EmptyState
      icon={<FolderOpenRoundedIcon />}
      title={
        publicPartial
          ? '已扫描范围内暂无匹配'
          : filtered
            ? '没有匹配的项目'
            : atRoot && !hasRootMount
              ? '此空间还没有挂载存储'
              : '这个目录是空的'
      }
      description={
        canUpload && !filtered && (hasRootMount || !atRoot) ? '拖拽文件或文件夹到此处，或点击左侧「+ 新建」开始上传。' : undefined
      }
      actions={
        <>
          {filtered && (
            <Button variant="outlined" onClick={onClearFilters}>
              清除筛选
            </Button>
          )}
          {!publicPartial && !filtered && atRoot && !hasRootMount && canManageStorage && (
            <Button variant="contained" component={Link} to="/admin/storage">
              管理存储
            </Button>
          )}
        </>
      }
    />
  );
}
