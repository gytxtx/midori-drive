import {
  Box,
  IconButton,
  Paper,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  Tooltip,
  Typography,
} from '@mui/material';
import DeleteOutlineRoundedIcon from '@mui/icons-material/DeleteOutlineRounded';
import EntryIcon from './EntryIcon';
import { fileKind, formatBytes, formatDate } from '../util';
import type { Entry } from '../types';

interface Props {
  entries: Entry[];
  admin: boolean;
  onOpen: (entry: Entry) => void;
  onDelete: (entry: Entry) => void;
}

export default function FileTable({ entries, admin, onOpen, onDelete }: Props) {
  return (
    <TableContainer component={Paper} variant="outlined" sx={{ borderRadius: 4, borderColor: 'divider' }}>
      <Table size="small" sx={{ '& td, & th': { px: { xs: 1.5, sm: 2 } } }}>
        <TableHead>
          <TableRow>
            <TableCell>名称</TableCell>
            <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>
              大小
            </TableCell>
            <TableCell sx={{ display: { xs: 'none', sm: 'table-cell' }, whiteSpace: 'nowrap' }}>
              修改时间
            </TableCell>
            {admin && <TableCell padding="none" />}
          </TableRow>
        </TableHead>
        <TableBody>
          {entries.map((entry) => {
            const kind = entry.type === 'folder' ? 'folder' : fileKind(entry.name, entry.contentType);
            return (
              <TableRow
                key={`${entry.type}:${entry.name}`}
                hover
                onClick={() => onOpen(entry)}
                sx={{ cursor: 'pointer', '&:last-child td': { borderBottom: 0 } }}
              >
                <TableCell>
                  <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5, minWidth: 0 }}>
                    <EntryIcon kind={kind} size={32} />
                    <Typography variant="body2" noWrap title={entry.name} sx={{ fontWeight: 500 }}>
                      {entry.name}
                    </Typography>
                  </Box>
                </TableCell>
                <TableCell align="right" sx={{ whiteSpace: 'nowrap', color: 'text.secondary', fontSize: 13 }}>
                  {entry.type === 'folder' ? '—' : formatBytes(entry.size)}
                </TableCell>
                <TableCell
                  sx={{
                    display: { xs: 'none', sm: 'table-cell' },
                    whiteSpace: 'nowrap',
                    color: 'text.secondary',
                    fontSize: 13,
                  }}
                >
                  {entry.type === 'folder' ? '—' : formatDate(entry.modified)}
                </TableCell>
                {admin && (
                  <TableCell padding="none" align="right" sx={{ pr: 1 }}>
                    <Tooltip title="删除">
                      <IconButton
                        size="small"
                        aria-label={`删除 ${entry.name}`}
                        onClick={(event) => {
                          event.stopPropagation();
                          onDelete(entry);
                        }}
                      >
                        <DeleteOutlineRoundedIcon fontSize="small" />
                      </IconButton>
                    </Tooltip>
                  </TableCell>
                )}
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </TableContainer>
  );
}
