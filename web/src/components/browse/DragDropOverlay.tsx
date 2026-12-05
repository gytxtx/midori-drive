import CloudUploadRoundedIcon from '@mui/icons-material/CloudUploadRounded';
import { Box, Fade, Typography } from '@mui/material';
import { mdFadeTransition, mdLayer, mdRadius } from '../../theme';

/** Full-canvas drag-and-drop overlay displayed when files are dragged over a writable directory. */
export default function DragDropOverlay({ active, targetLabel }: { active: boolean; targetLabel: string }) {
  return (
    <Fade {...mdFadeTransition} in={active} unmountOnExit>
      <Box
        aria-hidden
        sx={{
          position: 'absolute',
          inset: 10,
          zIndex: mdLayer.dragOverlay,
          borderRadius: mdRadius.card,
          border: '2px dashed var(--md-sys-color-primary)',
          bgcolor: 'color-mix(in srgb, var(--md-sys-color-primary-container) 78%, transparent)',
          backdropFilter: 'blur(6px)',
          display: 'grid',
          placeItems: 'center',
          pointerEvents: 'none',
        }}
      >
        <Box sx={{ textAlign: 'center', px: 3 }}>
          <Box
            sx={{
              width: 64,
              height: 64,
              borderRadius: mdRadius.tile,
              mx: 'auto',
              mb: 1.5,
              display: 'grid',
              placeItems: 'center',
              bgcolor: 'var(--md-sys-color-primary)',
              color: 'var(--md-sys-color-on-primary)',
            }}
          >
            <CloudUploadRoundedIcon fontSize="large" />
          </Box>
          <Typography variant="h6" sx={{ fontWeight: 600, color: 'var(--md-sys-color-on-primary-container)' }}>
            松开即可上传到「{targetLabel}」
          </Typography>
          <Typography variant="body2" sx={{ mt: 0.5, color: 'var(--md-sys-color-on-primary-container)', opacity: 0.85 }}>
            支持多文件与文件夹，后台队列不阻塞浏览
          </Typography>
        </Box>
      </Box>
    </Fade>
  );
}
