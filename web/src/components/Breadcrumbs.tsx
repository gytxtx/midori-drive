import { Breadcrumbs as MuiBreadcrumbs, Link, Typography } from '@mui/material';
import ChevronRightRoundedIcon from '@mui/icons-material/ChevronRightRounded';
import HomeRoundedIcon from '@mui/icons-material/HomeRounded';
import { Link as RouterLink } from 'react-router-dom';
import { browseUrl } from '../util';

export default function Breadcrumbs({ path }: { path: string }) {
  const parts = path ? path.split('/').filter(Boolean) : [];

  return (
    <MuiBreadcrumbs
      maxItems={4}
      itemsAfterCollapse={2}
      itemsBeforeCollapse={1}
      separator={<ChevronRightRoundedIcon sx={{ fontSize: 16, color: 'text.secondary' }} />}
      sx={{ '& .MuiBreadcrumbs-ol': { flexWrap: 'nowrap' }, '& .MuiBreadcrumbs-li': { minWidth: 0 } }}
    >
      <Link
        component={RouterLink}
        to="/"
        underline="hover"
        sx={{
          display: 'inline-flex',
          alignItems: 'center',
          gap: 0.5,
          color: parts.length === 0 ? 'text.primary' : 'text.secondary',
          fontWeight: parts.length === 0 ? 600 : 400,
        }}
      >
        <HomeRoundedIcon sx={{ fontSize: 17 }} />
        全部文件
      </Link>
      {parts.map((part, index) => {
        const target = parts.slice(0, index + 1).join('/');
        const last = index === parts.length - 1;
        if (last) {
          return (
            <Typography key={target} color="text.primary" sx={{ fontWeight: 600 }} noWrap>
              {part}
            </Typography>
          );
        }
        return (
          <Link
            key={target}
            component={RouterLink}
            to={browseUrl(target)}
            underline="hover"
            color="text.secondary"
            noWrap
          >
            {part}
          </Link>
        );
      })}
    </MuiBreadcrumbs>
  );
}
