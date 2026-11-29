import ArrowDownwardRoundedIcon from '@mui/icons-material/ArrowDownwardRounded';
import ArrowUpwardRoundedIcon from '@mui/icons-material/ArrowUpwardRounded';
import CheckRoundedIcon from '@mui/icons-material/CheckRounded';
import SortRoundedIcon from '@mui/icons-material/SortRounded';
import { Box, Button, ListItemIcon, ListSubheader, Menu, MenuItem } from '@mui/material';
import { useId, useState } from 'react';
import type { FolderPlacement, SortKey, SortOrder } from '../../../../shared/browse';

export const SORT_LABELS: Record<SortKey, string> = { name: '名称', modified: '修改日期', size: '文件大小' };
export const SORT_KEYS: SortKey[] = ['name', 'modified', 'size'];
export const FOLDER_PLACEMENT_LABELS: Record<FolderPlacement, string> = { first: '置于顶部', mixed: '与文件混合' };

const ORDER_LABELS: Record<SortKey, Record<SortOrder, string>> = {
  name: { asc: 'A 到 Z', desc: 'Z 到 A' },
  modified: { asc: '从旧到新', desc: '从新到旧' },
  size: { asc: '从小到大', desc: '从大到小' },
};

function SortGroup<T extends string>({
  label,
  values,
  labels,
  selected,
  onChoose,
}: {
  label: string;
  values: readonly T[];
  labels: Record<T, string>;
  selected: T;
  onChoose: (value: T) => void;
}) {
  const labelId = useId();
  return (
    <Box component="li" role="presentation" sx={{ py: 0.5, '& + &': { borderTop: '1px solid var(--md-sys-color-outline-variant)' } }}>
      <ListSubheader component="div" id={labelId} disableSticky sx={{ bgcolor: 'transparent', lineHeight: '32px', fontSize: 12 }}>
        {label}
      </ListSubheader>
      <Box component="ul" role="group" aria-labelledby={labelId} sx={{ m: 0, p: 0 }}>
        {values.map((value) => (
          <MenuItem
            key={value}
            role="menuitemradio"
            aria-checked={selected === value}
            selected={selected === value}
            onClick={() => onChoose(value)}
            sx={{ minHeight: 36, '@media (pointer: coarse)': { minHeight: 44 } }}
          >
            <ListItemIcon sx={{ visibility: selected === value ? 'visible' : 'hidden' }}>
              <CheckRoundedIcon fontSize="small" sx={{ color: 'primary.main' }} />
            </ListItemIcon>
            {labels[value]}
          </MenuItem>
        ))}
      </Box>
    </Box>
  );
}

export default function BrowseSortMenu({
  sort,
  order,
  folders,
  onSortChange,
  onOrderChange,
}: {
  sort: SortKey;
  order: SortOrder;
  folders?: { value: FolderPlacement; onChange: (value: FolderPlacement) => void };
  onSortChange: (value: SortKey) => void;
  onOrderChange: (value: SortOrder) => void;
}) {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const menuId = useId();
  const close = () => setAnchor(null);
  return (
    <>
      <Button
        size="small"
        variant={folders && anchor ? 'tonal' : 'text'}
        startIcon={folders ? <SortRoundedIcon /> : undefined}
        endIcon={folders ? undefined : order === 'asc' ? <ArrowUpwardRoundedIcon /> : <ArrowDownwardRoundedIcon />}
        aria-label={`排序：${SORT_LABELS[sort]}，${ORDER_LABELS[sort][order]}`}
        aria-haspopup="menu"
        aria-expanded={Boolean(anchor)}
        aria-controls={anchor ? menuId : undefined}
        onClick={(event) => setAnchor(event.currentTarget)}
        sx={{
          minHeight: 36,
          px: 1.5,
          whiteSpace: 'nowrap',
          ...(folders &&
            !anchor && {
              color: 'text.secondary',
              '@media (hover: hover)': { '&:hover': { bgcolor: 'action.hover' } },
            }),
          '@media (pointer: coarse)': { minHeight: 44 },
          '& svg': { fontSize: 18 },
        }}
      >
        {folders ? '排序' : SORT_LABELS[sort]}
      </Button>
      <Menu
        anchorEl={anchor}
        open={Boolean(anchor)}
        onClose={close}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }}
        transformOrigin={{ vertical: 'top', horizontal: 'right' }}
        slotProps={{ paper: { sx: { minWidth: 224 } }, list: { id: menuId, 'aria-label': '排序方式', disablePadding: true } }}
      >
        <SortGroup
          label="排序依据"
          values={SORT_KEYS}
          labels={SORT_LABELS}
          selected={sort}
          onChoose={(next) => {
            if (next !== sort) onSortChange(next);
            close();
          }}
        />
        <SortGroup
          label="排序方向"
          values={['asc', 'desc']}
          labels={ORDER_LABELS[sort]}
          selected={order}
          onChoose={(next) => {
            onOrderChange(next);
            close();
          }}
        />
        {folders && (
          <SortGroup
            label="文件夹"
            values={['first', 'mixed']}
            labels={FOLDER_PLACEMENT_LABELS}
            selected={folders.value}
            onChoose={(next) => {
              folders.onChange(next);
              close();
            }}
          />
        )}
      </Menu>
    </>
  );
}
