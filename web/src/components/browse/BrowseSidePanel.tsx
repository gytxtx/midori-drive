import { Box, Dialog } from '@mui/material';
import { mdRadius } from '../../theme';
import type { Entry, FileEntry, Space, Stats } from '../../types';
import DetailsPanel from '../DetailsPanel';

interface BrowseSidePanelProps {
  open: boolean;
  stacked: boolean;
  folderName: string;
  path: string;
  space: Space;
  stats: Stats | null;
  folderCount: number;
  fileCount: number;
  selected: Entry[];
  admin: boolean;
  onClose: () => void;
  onOpen: (entry: Entry) => void;
  onDelete: (entries: Entry[]) => void;
  onCopyLink: (entry: FileEntry) => void;
  onShare?: (entry: FileEntry) => void;
  onPublish?: (entry: FileEntry) => void;
}

/** Desktop sticky inspector and mobile details dialog sharing one DetailsPanel instance. */
export default function BrowseSidePanel({ open, stacked, ...details }: BrowseSidePanelProps) {
  const panel = <DetailsPanel {...details} />;

  return (
    <>
      {open && !stacked && (
        <Box
          component="aside"
          aria-label="详情面板"
          className="md-fade-in"
          sx={{
            width: 316,
            flexShrink: 0,
            position: 'sticky',
            top: 82,
            minHeight: 'calc(100dvh - 104px)',
            maxHeight: 'calc(100dvh - 104px)',
            overflowY: 'auto',
            borderRadius: mdRadius.panel,
            border: '1px solid var(--md-sys-color-outline-variant)',
            scrollbarWidth: 'none',
            bgcolor: 'var(--md-sys-color-surface-container-low)',
          }}
        >
          {panel}
        </Box>
      )}

      <Dialog open={open && stacked} onClose={details.onClose} fullWidth maxWidth="xs" aria-labelledby="details-panel-title">
        {panel}
      </Dialog>
    </>
  );
}
