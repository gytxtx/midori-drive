import { Box } from '@mui/material';
import { Outlet } from 'react-router-dom';
import TopBar from './TopBar';
import type { ColorMode } from '../theme';

export default function Layout({ mode, onToggleMode }: { mode: ColorMode; onToggleMode: () => void }) {
  return (
    <Box sx={{ minHeight: '100dvh', display: 'flex', flexDirection: 'column', bgcolor: 'background.default' }}>
      <TopBar mode={mode} onToggleMode={onToggleMode} />
      <Box
        component="main"
        sx={{
          flex: 1,
          width: '100%',
          maxWidth: 1180,
          mx: 'auto',
          px: { xs: 2, sm: 3 },
          py: { xs: 2, sm: 3 },
        }}
      >
        <Outlet />
      </Box>
      <Box
        component="footer"
        sx={{ py: 3, textAlign: 'center', color: 'text.secondary', fontSize: 12, letterSpacing: 0.2 }}
      >
        小绿网盘 · Cloudflare R2
      </Box>
    </Box>
  );
}
