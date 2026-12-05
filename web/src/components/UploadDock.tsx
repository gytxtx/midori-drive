import CheckCircleRoundedIcon from '@mui/icons-material/CheckCircleRounded';
import CloseRoundedIcon from '@mui/icons-material/CloseRounded';
import CloudUploadRoundedIcon from '@mui/icons-material/CloudUploadRounded';
import ExpandLessRoundedIcon from '@mui/icons-material/ExpandLessRounded';
import ExpandMoreRoundedIcon from '@mui/icons-material/ExpandMoreRounded';
import ReplayRoundedIcon from '@mui/icons-material/ReplayRounded';
import { Alert, Box, Button, Collapse, Fade, IconButton, LinearProgress, Paper, Tooltip, Typography } from '@mui/material';
import { useEffect, useId, useState } from 'react';
import {
  mdFadeTransition,
  mdFloatingShadow,
  mdLayer,
  mdMobileNavOffset,
  mdRadius,
  mdSafeArea,
  mdSurface,
  mdTouchSelectionClearance,
} from '../theme';
import { type UploadItem, useUploadQueue } from '../upload-queue';
import { formatBytes } from '../util';

function statusText(item: UploadItem): string {
  switch (item.status) {
    case 'queued':
      return '等待中';
    case 'uploading':
      return `${Math.round(item.progress * 100)}%`;
    case 'done':
      return '已完成';
    case 'canceled':
      return '已取消';
    case 'error':
      return '失败';
  }
}

/** Floating bottom-right upload dock allowing non-blocking directory browsing. */
export default function UploadDock() {
  const { items, notice, clearNotice, busy, cancelItem, retryItem, removeItem, clearCompleted } = useUploadQueue();
  const [collapsed, setCollapsed] = useState(false);
  const [hidden, setHidden] = useState(false);
  const detailsId = useId();

  useEffect(() => {
    if (items.length > 0) setHidden(false);
  }, [items.length]);

  const visible = !hidden && (items.length > 0 || Boolean(notice));
  const doneCount = items.filter((item) => item.status === 'done').length;
  const errorCount = items.filter((item) => item.status === 'error').length;
  const activeCount = items.filter((item) => item.status === 'uploading' || item.status === 'queued').length;
  const totalBytes = items.reduce((sum, item) => sum + item.file.size, 0);
  const uploadedBytes = items.reduce((sum, item) => {
    if (item.status === 'done') return sum + item.file.size;
    if (item.status === 'uploading') return sum + item.file.size * item.progress;
    return sum;
  }, 0);
  const overallProgress = totalBytes > 0 ? Math.round((uploadedBytes / totalBytes) * 100) : 0;

  const headerTitle = busy
    ? `正在上传 ${activeCount} 项 (${overallProgress}%)`
    : errorCount > 0
      ? `上传结束：${doneCount} 项成功，${errorCount} 项失败`
      : items.length > 0
        ? `已完成 ${doneCount} 项上传`
        : '上传提示';

  return (
    <Fade {...mdFadeTransition} in={visible} unmountOnExit>
      <Paper
        role="region"
        aria-label="上传队列"
        aria-hidden={!visible}
        inert={!visible}
        onKeyDown={(event) => {
          if (event.key === 'Escape' && !busy) setHidden(true);
        }}
        sx={{
          pointerEvents: visible ? 'auto' : 'none',
          position: 'fixed',
          right: { xs: `calc(12px + ${mdSafeArea.right})`, sm: 24 },
          bottom: { xs: mdMobileNavOffset, md: 20 },
          '#root:has(.md-touch-selection:not([inert])) &': {
            bottom: {
              xs: `calc(${mdMobileNavOffset} + ${mdTouchSelectionClearance.xs})`,
              sm: `calc(${mdMobileNavOffset} + ${mdTouchSelectionClearance.sm})`,
              md: `calc(24px + ${mdTouchSelectionClearance.sm})`,
            },
          },
          width: { xs: `calc(100vw - 24px - ${mdSafeArea.left} - ${mdSafeArea.right})`, sm: 380 },
          maxWidth: `calc(100vw - 24px - ${mdSafeArea.left} - ${mdSafeArea.right})`,
          zIndex: mdLayer.uploadDock,
          borderRadius: mdRadius.card,
          overflow: 'hidden',
          bgcolor: mdSurface.elevated,
          boxShadow: mdFloatingShadow,
        }}
      >
        <Box
          sx={{
            display: 'flex',
            alignItems: 'center',
            gap: 1,
            px: 2,
            py: 1.25,
            bgcolor: mdSurface.highest,
          }}
        >
          <CloudUploadRoundedIcon fontSize="small" color="primary" />
          <Typography role={busy ? undefined : 'status'} variant="subtitle2" noWrap className="md-tabular" sx={{ flex: 1, minWidth: 0 }}>
            {headerTitle}
          </Typography>
          {items.length > 0 && (
            <Tooltip title={collapsed ? '展开队列' : '收起队列'}>
              <IconButton
                size="small"
                onClick={() => setCollapsed((value) => !value)}
                aria-label={collapsed ? '展开队列' : '收起队列'}
                aria-expanded={!collapsed}
                aria-controls={detailsId}
              >
                {collapsed ? <ExpandLessRoundedIcon fontSize="small" /> : <ExpandMoreRoundedIcon fontSize="small" />}
              </IconButton>
            </Tooltip>
          )}
          {!busy && (
            <Tooltip title="关闭">
              <IconButton size="small" onClick={() => setHidden(true)} aria-label="关闭上传队列">
                <CloseRoundedIcon fontSize="small" />
              </IconButton>
            </Tooltip>
          )}
        </Box>

        {busy && collapsed && (
          <LinearProgress variant="determinate" value={overallProgress} aria-label="整体上传进度" sx={{ height: 3, borderRadius: 0 }} />
        )}

        <Collapse in={!collapsed} id={detailsId}>
          {notice && (
            <Alert severity="info" onClose={clearNotice} sx={{ m: 1.5, mb: items.length ? 0.5 : 1.5 }}>
              {notice}
            </Alert>
          )}

          {items.length > 0 && (
            <>
              <Box sx={{ maxHeight: 'min(280px, 40dvh)', overflowY: 'auto', px: 2, py: 0.5 }}>
                {items.map((item) => (
                  <Box
                    key={item.id}
                    sx={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 1,
                      py: 1,
                      '& + &': { borderTop: '1px solid', borderColor: 'divider' },
                    }}
                  >
                    <Box sx={{ flex: 1, minWidth: 0 }}>
                      <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 1 }}>
                        <Typography variant="body2" noWrap title={item.relativePath} sx={{ fontWeight: 500 }}>
                          {item.relativePath}
                        </Typography>
                        <Typography variant="caption" color="text.secondary" className="md-tabular" sx={{ flexShrink: 0 }}>
                          {formatBytes(item.file.size)}
                        </Typography>
                      </Box>
                      {(item.status === 'uploading' || item.status === 'queued') && (
                        <LinearProgress
                          variant="determinate"
                          value={Math.round(item.progress * 100)}
                          aria-label={`${item.relativePath} 上传进度`}
                          sx={{ mt: 0.75 }}
                        />
                      )}
                      <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', mt: 0.5, gap: 1 }}>
                        <Typography variant="caption" color={item.status === 'error' ? 'error' : 'text.secondary'} noWrap>
                          {item.error ||
                            `${item.target.space === 'private' ? '我的空间' : '公开区'}：${item.directory ? `/${item.directory}` : '根目录'}`}
                        </Typography>
                        <Typography variant="caption" color="text.secondary" className="md-tabular" sx={{ flexShrink: 0 }}>
                          {statusText(item)}
                        </Typography>
                      </Box>
                    </Box>

                    {(item.status === 'uploading' || item.status === 'queued') && (
                      <Tooltip title="取消">
                        <IconButton size="small" onClick={() => cancelItem(item)} aria-label="取消上传">
                          <CloseRoundedIcon fontSize="small" />
                        </IconButton>
                      </Tooltip>
                    )}
                    {item.status === 'error' && (
                      <Tooltip title="重试">
                        <IconButton size="small" onClick={() => retryItem(item)} aria-label="重试上传">
                          <ReplayRoundedIcon fontSize="small" />
                        </IconButton>
                      </Tooltip>
                    )}
                    {item.status === 'done' && <CheckCircleRoundedIcon color="success" fontSize="small" />}
                    {(item.status === 'done' || item.status === 'canceled' || item.status === 'error') && (
                      <Tooltip title="移除">
                        <IconButton size="small" onClick={() => removeItem(item.id)} aria-label="移除">
                          <CloseRoundedIcon fontSize="small" />
                        </IconButton>
                      </Tooltip>
                    )}
                  </Box>
                ))}
              </Box>

              {doneCount + errorCount > 0 && (
                <Box sx={{ display: 'flex', justifyContent: 'flex-end', px: 2, pb: 1.25 }}>
                  <Button size="small" onClick={clearCompleted}>
                    移除已结束任务
                  </Button>
                </Box>
              )}
            </>
          )}
        </Collapse>
      </Paper>
    </Fade>
  );
}
