import AndroidRoundedIcon from '@mui/icons-material/AndroidRounded';
import ArticleRoundedIcon from '@mui/icons-material/ArticleRounded';
import AudiotrackRoundedIcon from '@mui/icons-material/AudiotrackRounded';
import DescriptionRoundedIcon from '@mui/icons-material/DescriptionRounded';
import FolderRoundedIcon from '@mui/icons-material/FolderRounded';
import FolderZipRoundedIcon from '@mui/icons-material/FolderZipRounded';
import ImageRoundedIcon from '@mui/icons-material/ImageRounded';
import InsertDriveFileRoundedIcon from '@mui/icons-material/InsertDriveFileRounded';
import MovieRoundedIcon from '@mui/icons-material/MovieRounded';
import PictureAsPdfRoundedIcon from '@mui/icons-material/PictureAsPdfRounded';
import type { FileKind } from '../types';

const styles: Record<FileKind, [typeof FolderRoundedIcon, string]> = {
  folder: [FolderRoundedIcon, 'var(--md-sys-color-primary)'],
  image: [ImageRoundedIcon, 'var(--md-sys-color-tertiary)'],
  video: [MovieRoundedIcon, 'var(--md-sys-color-tertiary)'],
  audio: [AudiotrackRoundedIcon, 'var(--md-sys-color-tertiary)'],
  markdown: [ArticleRoundedIcon, 'var(--md-sys-color-secondary)'],
  text: [DescriptionRoundedIcon, 'var(--md-sys-color-on-surface-variant)'],
  pdf: [PictureAsPdfRoundedIcon, 'var(--md-sys-color-secondary)'],
  archive: [FolderZipRoundedIcon, 'var(--md-sys-color-secondary)'],
  apk: [AndroidRoundedIcon, 'var(--md-sys-color-primary)'],
  other: [InsertDriveFileRoundedIcon, 'var(--md-sys-color-on-surface-variant)'],
};

export default function EntryIcon({ kind, size = 26 }: { kind: FileKind; size?: number }) {
  const [Icon, color] = styles[kind];

  // Entry glyphs scale to their list, thumbnail, or preview slot.
  return <Icon aria-hidden sx={{ fontSize: size, color, flexShrink: 0 }} />;
}
