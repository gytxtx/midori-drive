import CloseRoundedIcon from '@mui/icons-material/CloseRounded';
import ContentCopyRoundedIcon from '@mui/icons-material/ContentCopyRounded';
import DeleteOutlineRoundedIcon from '@mui/icons-material/DeleteOutlineRounded';
import DownloadRoundedIcon from '@mui/icons-material/DownloadRounded';
import OpenInNewRoundedIcon from '@mui/icons-material/OpenInNewRounded';
import PublishRoundedIcon from '@mui/icons-material/PublishRounded';
import ShareOutlinedIcon from '@mui/icons-material/ShareOutlined';
import { Box, Button, IconButton, Tooltip, Typography } from '@mui/material';
import type { ReactNode } from 'react';
import { useAccountScope } from '../account-scope';
import { mdRadius, mdStateLayer, mdSurface } from '../theme';
import type { Entry, FileEntry, FileKind, Space, Stats } from '../types';
import { fileExtension, fileKind, fileUrl, formatBytes, formatDate, joinPath } from '../util';
import EntryIcon from './EntryIcon';

interface Props {
  titleId: string;
  folderName: string;
  path: string;
  space: Space;
  stats: Stats | null;
  folderCount: number;
  fileCount: number;
  selected: Entry[];
  admin: boolean;
  onClose: () => void;
  onOpen: (entry: Entry) => void;
  onDelete: (entries: Entry[]) => void;
  onCopyLink: (entry: FileEntry) => void;
  onShare?: (entry: FileEntry) => void;
  onPublish?: (entry: FileEntry) => void;
}

const kindLabels: Record<FileKind, string> = {
  folder: '文件夹',
  image: '图片',
  video: '视频',
  audio: '音频',
  markdown: 'Markdown',
  text: '文本',
  pdf: 'PDF',
  archive: '压缩包',
  apk: '安装包',
  other: '文件',
};

const detailListSx = {
  m: 0,
  px: 1.5,
  borderRadius: mdRadius.control,
  bgcolor: mdSurface.card,
  '& > div + div': { borderTop: '1px solid', borderColor: 'divider' },
} as const;

function Row({ label, value }: { label: string; value: string }) {
  return (
    <Box
      sx={{
        display: 'flex',
        gap: 2,
        py: 1,
        typography: 'body2',
      }}
    >
      <Box component="dt" sx={{ color: 'text.secondary', flexShrink: 0 }}>
        {label}
      </Box>
      <Box component="dd" className="md-tabular" sx={{ textAlign: 'right', overflowWrap: 'anywhere', minWidth: 0, ml: 'auto' }}>
        {value}
      </Box>
    </Box>
  );
}

function PreviewBox({ kind, imageUrl }: { kind: FileKind; imageUrl?: string }) {
  return (
    <Box
      sx={{
        height: 156,
        borderRadius: mdRadius.tile,
        bgcolor: mdSurface.elevated,
        display: 'grid',
        placeItems: 'center',
        overflow: 'hidden',
        mb: 2,
      }}
    >
      {imageUrl ? (
        <Box component="img" src={imageUrl} alt="" loading="lazy" sx={{ width: '100%', height: '100%', objectFit: 'cover' }} />
      ) : (
        <EntryIcon kind={kind} size={60} />
      )}
    </Box>
  );
}

function ActionButton({
  children,
  onClick,
  href,
  download,
  danger,
}: {
  children: ReactNode;
  onClick?: () => void;
  href?: string;
  download?: boolean;
  danger?: boolean;
}) {
  const sx = danger
    ? {
        bgcolor: 'var(--md-sys-color-error-container)',
        color: 'var(--md-sys-color-on-error-container)',
        '&:hover': {
          bgcolor: mdStateLayer('var(--md-sys-color-error-container)', 'var(--md-sys-color-on-error-container)'),
        },
      }
    : {
        bgcolor: 'var(--md-sys-color-secondary-container)',
        color: 'var(--md-sys-color-on-secondary-container)',
        '&:hover': {
          bgcolor: mdStateLayer('var(--md-sys-color-secondary-container)', 'var(--md-sys-color-on-secondary-container)'),
        },
      };

  return href ? (
    <Button component="a" href={href} download={download} size="small" sx={{ gap: 0.75, ...sx }}>
      {children}
    </Button>
  ) : (
    <Button onClick={onClick} size="small" sx={{ gap: 0.75, ...sx }}>
      {children}
    </Button>
  );
}

/** Right-hand M3 inspector showing details and quick actions for the active directory or selection. */
export default function DetailsPanel({
  titleId,
  folderName,
  path,
  space,
  stats,
  folderCount,
  fileCount,
  selected,
  admin,
  onClose,
  onOpen,
  onDelete,
  onCopyLink,
  onShare,
  onPublish,
}: Props) {
  const accountId = useAccountScope();
  const single = selected.length === 1 ? selected[0] : null;
  const files = selected.filter((entry): entry is FileEntry => entry.type === 'file');

  let body: ReactNode;

  if (selected.length > 1) {
    const totalBytes = files.reduce((sum, entry) => sum + entry.size, 0);
    body = (
      <>
        <PreviewBox kind="other" />
        <Typography component="h3" variant="subtitle1" className="md-tabular" sx={{ fontWeight: 600, mb: 0.5 }}>
          已选择 {selected.length} 项
        </Typography>
        <Typography variant="body2" color="text.secondary" className="md-tabular" sx={{ mb: 2 }}>
          {selected.length - files.length} 个文件夹、{files.length} 个文件，共 {formatBytes(totalBytes)}
        </Typography>
        <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.25, mb: 2 }}>
          {selected.slice(0, 6).map((entry) => (
            <Box key={entry.name} sx={{ display: 'flex', alignItems: 'center', gap: 1, minWidth: 0, py: 0.5 }}>
              <EntryIcon kind={entry.type === 'folder' ? 'folder' : fileKind(entry.name, entry.contentType)} size={20} />
              <Typography variant="body2" noWrap title={entry.name}>
                {entry.name}
              </Typography>
            </Box>
          ))}
          {selected.length > 6 && (
            <Typography variant="caption" color="text.secondary">
              还有 {selected.length - 6} 项
            </Typography>
          )}
        </Box>
        {admin && (
          <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1 }}>
            <ActionButton danger onClick={() => onDelete(selected)}>
              <DeleteOutlineRoundedIcon fontSize="small" />
              删除所选
            </ActionButton>
          </Box>
        )}
      </>
    );
  } else if (single) {
    const kind: FileKind = single.type === 'folder' ? 'folder' : fileKind(single.name, single.contentType);
    const imageUrl =
      single.type === 'file' && kind === 'image' && !['heic', 'heif'].includes(fileExtension(single.name))
        ? fileUrl(joinPath(path, single.name), true, space, accountId)
        : undefined;

    body = (
      <>
        <PreviewBox kind={kind} imageUrl={imageUrl} />
        <Typography component="h3" variant="subtitle1" sx={{ fontWeight: 600, mb: 1.5, wordBreak: 'break-word' }}>
          {single.name}
        </Typography>
        <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.75, mb: 2.5 }}>
          <ActionButton onClick={() => onOpen(single)}>
            <OpenInNewRoundedIcon fontSize="small" />
            {single.type === 'folder' ? '打开' : '预览'}
          </ActionButton>
          {single.type === 'file' && (
            <>
              <ActionButton href={fileUrl(joinPath(path, single.name), false, space, accountId)} download>
                <DownloadRoundedIcon fontSize="small" />
                下载
              </ActionButton>
              {onShare && (
                <ActionButton onClick={() => onShare(single)}>
                  <ShareOutlinedIcon fontSize="small" />
                  分享
                </ActionButton>
              )}
              {onPublish && (
                <ActionButton onClick={() => onPublish(single)}>
                  <PublishRoundedIcon fontSize="small" />
                  发布
                </ActionButton>
              )}
              {space === 'public' && (
                <Tooltip title="复制链接">
                  <IconButton
                    size="small"
                    onClick={() => onCopyLink(single)}
                    aria-label="复制链接"
                    sx={{
                      bgcolor: mdSurface.elevated,
                      color: 'var(--md-sys-color-on-surface-variant)',
                    }}
                  >
                    <ContentCopyRoundedIcon fontSize="small" />
                  </IconButton>
                </Tooltip>
              )}
            </>
          )}
          {admin && (
            <ActionButton danger onClick={() => onDelete([single])}>
              <DeleteOutlineRoundedIcon fontSize="small" />
              删除
            </ActionButton>
          )}
        </Box>
        <Typography variant="overline" color="text.secondary" sx={{ display: 'block', mb: 0.5 }}>
          {kindLabels[kind]}详情
        </Typography>
        <Box component="dl" sx={detailListSx}>
          <Row label="类型" value={kindLabels[kind]} />
          {single.type === 'file' && <Row label="大小" value={formatBytes(single.size)} />}
          {single.type === 'file' && <Row label="修改时间" value={formatDate(single.modified)} />}
          <Row label="位置" value={path ? `/${path}` : '根目录'} />
        </Box>
      </>
    );
  } else {
    body = (
      <>
        <PreviewBox kind="folder" />
        <Typography component="h3" variant="subtitle1" sx={{ fontWeight: 600, mb: 0.75 }}>
          {folderName}
        </Typography>
        <Typography variant="body2" color="text.secondary" className="md-tabular" sx={{ mb: 2 }}>
          当前页 {folderCount} 个文件夹、{fileCount} 个文件
          {stats
            ? `；含子目录共 ${stats.folders} 个文件夹、${stats.files} 个文件，合计 ${formatBytes(stats.bytes)}${stats.complete ? '' : '（部分）'}`
            : ''}
        </Typography>
        <Typography variant="overline" color="text.secondary" sx={{ display: 'block', mb: 0.5 }}>
          文件夹详情
        </Typography>
        <Box component="dl" sx={detailListSx}>
          <Row label="类型" value="文件夹" />
          <Row label="当前页" value={`${folderCount} 个文件夹、${fileCount} 个文件`} />
          {stats && <Row label="含子目录" value={`${stats.folders} 个文件夹、${stats.files} 个文件`} />}
          {stats && <Row label="合计大小" value={`${formatBytes(stats.bytes)}${stats.complete ? '' : '（部分）'}`} />}
          <Row label="位置" value={path ? `/${path}` : '根目录'} />
        </Box>
      </>
    );
  }

  return (
    <Box sx={{ p: 2.5 }}>
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 1.5 }}>
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Typography id={titleId} component="h2" variant="subtitle1" sx={{ fontWeight: 600 }}>
            详情
          </Typography>
        </Box>
        <IconButton size="small" onClick={onClose} aria-label="关闭详情">
          <CloseRoundedIcon fontSize="small" />
        </IconButton>
      </Box>
      {body}
    </Box>
  );
}
