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

const styles: Record<FileKind, [typeof FolderRoundedIcon, string]> = {
  folder: [FolderRoundedIcon, 'var(--md-sys-color-primary)'],
  image: [ImageRoundedIcon, 'var(--md-sys-color-error)'],
  video: [MovieRoundedIcon, 'var(--md-sys-color-error)'],
  audio: [AudiotrackRoundedIcon, 'var(--md-sys-color-tertiary)'],
  markdown: [ArticleRoundedIcon, 'var(--md-sys-color-secondary)'],
  text: [DescriptionRoundedIcon, 'var(--md-sys-color-on-surface-variant)'],
  pdf: [PictureAsPdfRoundedIcon, 'var(--md-sys-color-error)'],
  archive: [FolderZipRoundedIcon, 'var(--md-sys-color-secondary)'],
  apk: [AndroidRoundedIcon, 'var(--md-sys-color-primary)'],
  other: [InsertDriveFileRoundedIcon, 'var(--md-sys-color-on-surface-variant)'],
};

export default function EntryIcon({ kind, size = 26 }: { kind: FileKind; size?: number }) {
  const [Icon, color] = styles[kind];

  return <Icon aria-hidden sx={{ fontSize: size, color, flexShrink: 0 }} />;
}
