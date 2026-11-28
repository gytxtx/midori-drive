import { Box, Button, Card, CardContent, Stack, Typography } from '@mui/material';
import GroupRoundedIcon from '@mui/icons-material/GroupRounded';
import StorageRoundedIcon from '@mui/icons-material/StorageRounded';
import FolderRoundedIcon from '@mui/icons-material/FolderRounded';
import PublicRoundedIcon from '@mui/icons-material/PublicRounded';
import { Link } from 'react-router-dom';

const card = { borderRadius: '24px', bgcolor: 'var(--md-sys-color-surface-container)' };

export default function AdminPage() {
  return (
    <Box sx={{ maxWidth: 960, mx: 'auto', px: { xs: 2, md: 4 }, pt: 2, pb: { xs: 12, md: 4 } }}>
      <Stack spacing={2.5}>
        <Box>
          <Typography component="h1" variant="h4" sx={{ fontSize: { xs: '1.5rem', sm: '2rem' } }}>管理</Typography>
          <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
            管理账号、邀请链接与存储位置。
          </Typography>
        </Box>

        <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: '1fr', sm: 'repeat(2, minmax(0, 1fr))' } }}>
          <Card component="section" elevation={0} sx={card}>
            <CardContent>
              <Stack direction="row" spacing={1} alignItems="center">
                <GroupRoundedIcon color="primary" />
                <Typography component="h2" variant="h6">账号</Typography>
              </Stack>
              <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
                创建邀请链接、禁用账号、重置密码、调整角色，或打开某个账号的空间。
              </Typography>
              <Button component={Link} to="/admin/users" variant="contained" sx={{ mt: 2 }}>管理账号</Button>
            </CardContent>
          </Card>

          <Card component="section" elevation={0} sx={card}>
            <CardContent>
              <Stack direction="row" spacing={1} alignItems="center">
                <StorageRoundedIcon color="primary" />
                <Typography component="h2" variant="h6">存储</Typography>
              </Stack>
              <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
                添加 S3 兼容后端、管理挂载、设置只读或卸载存储位置。
              </Typography>
              <Button component={Link} to="/admin/storage" variant="contained" sx={{ mt: 2 }}>管理存储</Button>
            </CardContent>
          </Card>

          <Card component="section" elevation={0} sx={card}>
            <CardContent>
              <Stack direction="row" spacing={1} alignItems="center">
                <FolderRoundedIcon color="primary" />
                <Typography component="h2" variant="h6">我的空间</Typography>
              </Stack>
              <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
                进入自己的私有区；管理员也可以在账号页打开其他成员的空间。
              </Typography>
              <Button component={Link} to="/private" sx={{ mt: 2 }}>打开我的空间</Button>
            </CardContent>
          </Card>

          <Card component="section" elevation={0} sx={card}>
            <CardContent>
              <Stack direction="row" spacing={1} alignItems="center">
                <PublicRoundedIcon color="primary" />
                <Typography component="h2" variant="h6">公开区</Typography>
              </Stack>
              <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
                公开区对访客开放；发布任务会把私有文件复制到这里。
              </Typography>
              <Stack direction="row" spacing={1} sx={{ mt: 2 }}>
                <Button component={Link} to="/">浏览公开区</Button>
                <Button component={Link} to="/publish">发布任务</Button>
              </Stack>
            </CardContent>
          </Card>
        </Box>
      </Stack>
    </Box>
  );
}
