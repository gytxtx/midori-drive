import { AppBar, Avatar, Box, IconButton, Toolbar, Tooltip, Typography } from '@mui/material';
import CloudQueueRoundedIcon from '@mui/icons-material/CloudQueueRounded';
import DarkModeRoundedIcon from '@mui/icons-material/DarkModeRounded';
import LightModeRoundedIcon from '@mui/icons-material/LightModeRounded';
import AdminPanelSettingsRoundedIcon from '@mui/icons-material/AdminPanelSettingsRounded';
import { Link } from 'react-router-dom';
import type { ColorMode } from '../theme';

export default function TopBar({ mode, onToggleMode }: { mode: ColorMode; onToggleMode: () => void }) {
  return (
    <AppBar position="sticky">
      <Toolbar
        disableGutters
        sx={{
          width: '100%',
          maxWidth: 1180,
          mx: 'auto',
          px: { xs: 2, sm: 3 },
          minHeight: { xs: 60, sm: 64 },
          gap: 1,
        }}
      >
        <Box
          component={Link}
          to="/"
          sx={{ display: 'flex', alignItems: 'center', gap: 1.25, minWidth: 0 }}
          aria-label="小绿网盘首页"
        >
          <Avatar
            variant="rounded"
            sx={{
              width: 38,
              height: 38,
              borderRadius: '13px',
              bgcolor: 'var(--md-sys-color-primary-container)',
              color: 'var(--md-sys-color-on-primary-container)',
            }}
          >
            <CloudQueueRoundedIcon fontSize="small" />
          </Avatar>
          <Box sx={{ minWidth: 0 }}>
            <Typography sx={{ fontWeight: 700, fontSize: 17, lineHeight: '20px' }} noWrap>
              小绿网盘
            </Typography>
            <Typography
              sx={{
                fontSize: 10.5,
                lineHeight: '14px',
                color: 'text.secondary',
                letterSpacing: 0.6,
                textTransform: 'uppercase',
              }}
              noWrap
            >
              Saibamidori Drive
            </Typography>
          </Box>
        </Box>

        <Box sx={{ flex: 1 }} />

        <Tooltip title={mode === 'dark' ? '切换到浅色模式' : '切换到深色模式'}>
          <IconButton onClick={onToggleMode} aria-label="切换主题">
            {mode === 'dark' ? <LightModeRoundedIcon /> : <DarkModeRoundedIcon />}
          </IconButton>
        </Tooltip>
        <Tooltip title="管理">
          <IconButton component={Link} to="/admin" aria-label="管理">
            <AdminPanelSettingsRoundedIcon />
          </IconButton>
        </Tooltip>
      </Toolbar>
    </AppBar>
  );
}
