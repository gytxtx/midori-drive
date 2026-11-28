import { Box, Card, CardActionArea, IconButton, Tooltip, Typography } from '@mui/material';
import { alpha } from '@mui/material/styles';
import DeleteOutlineRoundedIcon from '@mui/icons-material/DeleteOutlineRounded';
import EntryIcon from './EntryIcon';
import { fileKind, formatBytes, formatDate } from '../util';
import type { Entry } from '../types';

interface Props {
  entry: Entry;
  admin: boolean;
  onOpen: () => void;
  onDelete: () => void;
}

export default function FileCard({ entry, admin, onOpen, onDelete }: Props) {
  const kind = entry.type === 'folder' ? 'folder' : fileKind(entry.name, entry.contentType);
  const subtitle =
    entry.type === 'folder' ? '文件夹' : `${formatBytes(entry.size)} · ${formatDate(entry.modified)}`;

  return (
    <Card
      variant="outlined"
      sx={{
        position: 'relative',
        borderRadius: 4,
        borderColor: 'divider',
        bgcolor: 'background.paper',
        transition: 'border-color 160ms, transform 160ms, background-color 160ms',
        '&:hover': { borderColor: alpha('#71dc96', 0.55), transform: 'translateY(-1px)' },
        '&:focus-within': { borderColor: 'primary.main' },
      }}
    >
      <CardActionArea
        onClick={onOpen}
        sx={{
          p: 2,
          minHeight: 146,
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'flex-start',
          justifyContent: 'flex-start',
          gap: 1.25,
        }}
      >
        <EntryIcon kind={kind} />
        <Box sx={{ width: '100%', minWidth: 0 }}>
          <Typography
            variant="subtitle2"
            title={entry.name}
            sx={{
              fontWeight: 600,
              display: '-webkit-box',
              WebkitLineClamp: 2,
              WebkitBoxOrient: 'vertical',
              overflow: 'hidden',
              wordBreak: 'break-word',
            }}
          >
            {entry.name}
          </Typography>
          <Typography variant="caption" color="text.secondary" noWrap sx={{ display: 'block', mt: 0.25 }}>
            {subtitle}
          </Typography>
        </Box>
      </CardActionArea>
      {admin && (
        <Tooltip title={entry.type === 'folder' ? '删除文件夹' : '删除文件'}>
          <IconButton
            size="small"
            onClick={(event) => {
              event.stopPropagation();
              onDelete();
            }}
            aria-label={`删除 ${entry.name}`}
            sx={{
              position: 'absolute',
              top: 6,
              right: 6,
              opacity: { xs: 1, md: 0 },
              transition: 'opacity 160ms',
              bgcolor: 'background.paper',
              '&:hover': { bgcolor: 'errorContainer' },
              '.MuiCard-root:hover &': { opacity: 1 },
            }}
          >
            <DeleteOutlineRoundedIcon fontSize="small" />
          </IconButton>
        </Tooltip>
      )}
    </Card>
  );
}
