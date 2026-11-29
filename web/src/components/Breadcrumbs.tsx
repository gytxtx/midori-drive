import ChevronRightRoundedIcon from '@mui/icons-material/ChevronRightRounded';
import { Box, Link, Breadcrumbs as MuiBreadcrumbs } from '@mui/material';
import { useEffect, useRef } from 'react';
import { Link as RouterLink } from 'react-router-dom';
import { motionAllowed } from '../theme';
import type { Space } from '../types';
import { browseUrl } from '../util';

const crumbSx = {
  display: 'block',
  minWidth: 0,
  maxWidth: { xs: 180, sm: 260, md: 320 },
  px: 1.5,
  py: 0.75,
  borderRadius: 999,
  color: 'var(--md-sys-color-on-surface-variant)',
  typography: 'h6',
  whiteSpace: 'nowrap',
  overflow: 'hidden',
  textOverflow: 'ellipsis',
  textDecoration: 'none',
  [motionAllowed]: { transition: 'background-color var(--md-sys-motion-duration-short3) var(--md-sys-motion-easing-standard)' },
  '&:hover': { bgcolor: 'var(--md-sys-color-surface-container-high)' },
} as const;

const currentCrumbSx = {
  ...crumbSx,
  color: 'text.primary',
  '&:hover': { bgcolor: 'transparent' },
  '&:focus-visible': { outline: '2px solid var(--md-sys-color-primary)', outlineOffset: 2 },
} as const;

export default function Breadcrumbs({ path, space, accountId }: { path: string; space: Space; accountId?: string }) {
  const label = space === 'private' ? '我的空间' : '公开区';
  const scope = JSON.stringify([space, accountId, path]);
  const currentCrumb = useRef<HTMLSpanElement>(null);
  const previousScope = useRef(scope);
  useEffect(() => {
    if (previousScope.current === scope) return;
    previousScope.current = scope;
    const crumb = currentCrumb.current;
    if (!crumb) return;
    crumb.focus({ preventScroll: true });
    crumb.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [scope]);
  const parts = path ? path.split('/').filter(Boolean) : [];
  // Pull the first crumb into the nav's reserved gutter so its label lines up with the content below.
  const firstCrumbSx = { ...crumbSx, ml: -1.5 } as const;

  return (
    <MuiBreadcrumbs
      aria-label="目录路径"
      className="md-hscroll"
      maxItems={parts.length + 1}
      separator={
        <ChevronRightRoundedIcon
          aria-hidden
          sx={{ fontSize: { xs: 20, md: 22 }, color: 'var(--md-sys-color-on-surface-variant)', flexShrink: 0 }}
        />
      }
      sx={{
        display: 'flex',
        alignItems: 'center',
        gap: 0.25,
        minWidth: 0,
        overflowX: 'auto',
        minHeight: 40,
        mx: -1.5,
        px: 1.5,
        '& .MuiBreadcrumbs-ol': { flexWrap: 'nowrap', alignItems: 'center' },
        '& .MuiBreadcrumbs-separator': { mx: 0 },
      }}
    >
      {parts.length === 0 ? (
        <Box ref={currentCrumb} component="span" aria-current="page" tabIndex={-1} sx={{ ...currentCrumbSx, ml: -1.5 }}>
          {label}
        </Box>
      ) : (
        <Link component={RouterLink} to={browseUrl('', space, accountId)} sx={firstCrumbSx} title={label}>
          {label}
        </Link>
      )}
      {parts.map((part, index) => {
        const target = parts.slice(0, index + 1).join('/');
        const last = index === parts.length - 1;

        return last ? (
          <Box ref={currentCrumb} key={target} component="span" aria-current="page" tabIndex={-1} sx={currentCrumbSx} title={part}>
            {part}
          </Box>
        ) : (
          <Link key={target} component={RouterLink} to={browseUrl(target, space, accountId)} sx={crumbSx} title={part}>
            {part}
          </Link>
        );
      })}
    </MuiBreadcrumbs>
  );
}
