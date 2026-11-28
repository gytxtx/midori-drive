import { Avatar, useTheme } from '@mui/material';
import { alpha } from '@mui/material/styles';
import FolderRoundedIcon from '@mui/icons-material/FolderRounded';
import ImageRoundedIcon from '@mui/icons-material/ImageRounded';
import MovieRoundedIcon from '@mui/icons-material/MovieRounded';
import AudiotrackRoundedIcon from '@mui/icons-material/AudiotrackRounded';
import ArticleRoundedIcon from '@mui/icons-material/ArticleRounded';
import DescriptionRoundedIcon from '@mui/icons-material/DescriptionRounded';
import PictureAsPdfRoundedIcon from '@mui/icons-material/PictureAsPdfRounded';
import FolderZipRoundedIcon from '@mui/icons-material/FolderZipRounded';
import AndroidRoundedIcon from '@mui/icons-material/AndroidRounded';
import InsertDriveFileRoundedIcon from '@mui/icons-material/InsertDriveFileRounded';
import type { FileKind } from '../types';

export default function EntryIcon({ kind, size = 40 }: { kind: FileKind; size?: number }) {
  const theme = useTheme();

  const map: Record<FileKind, { icon: JSX.Element; color: string }> = {
    folder: { icon: <FolderRoundedIcon fontSize="small" />, color: theme.palette.warning.main },
    image: { icon: <ImageRoundedIcon fontSize="small" />, color: theme.palette.info.main },
    video: { icon: <MovieRoundedIcon fontSize="small" />, color: theme.palette.secondary.main },
    audio: { icon: <AudiotrackRoundedIcon fontSize="small" />, color: theme.palette.primary.main },
    markdown: { icon: <ArticleRoundedIcon fontSize="small" />, color: theme.palette.primary.main },
    text: { icon: <DescriptionRoundedIcon fontSize="small" />, color: theme.palette.info.main },
    pdf: { icon: <PictureAsPdfRoundedIcon fontSize="small" />, color: theme.palette.error.main },
    archive: { icon: <FolderZipRoundedIcon fontSize="small" />, color: theme.palette.warning.main },
    apk: { icon: <AndroidRoundedIcon fontSize="small" />, color: theme.palette.primary.main },
    other: { icon: <InsertDriveFileRoundedIcon fontSize="small" />, color: theme.palette.text.secondary },
  };

  const item = map[kind];
  return (
    <Avatar
      variant="rounded"
      sx={{
        width: size,
        height: size,
        borderRadius: `${Math.round(size * 0.35)}px`,
        bgcolor: alpha(item.color, 0.14),
        color: item.color,
      }}
    >
      {item.icon}
    </Avatar>
  );
}
