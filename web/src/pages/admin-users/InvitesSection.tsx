import LinkRoundedIcon from '@mui/icons-material/LinkRounded';
import { Box, Button, Divider, Stack, Typography } from '@mui/material';
import EmptyState from '../../components/ui/EmptyState';
import SectionCard from '../../components/ui/SectionCard';
import StatusChip, { type StatusTone } from '../../components/ui/StatusChip';
import type { AccountSummary, Invite } from '../../types';
import { formatDate } from '../../util';

interface InvitesSectionProps {
  invites: Invite[];
  accounts: AccountSummary[];
  busy: string | null;
  onRevoke: (id: string) => void;
}

function inviteStatus(invite: Invite): { label: string; tone: StatusTone } {
  if (invite.usedAt) return { label: '已使用', tone: 'neutral' };
  if (invite.revokedAt) return { label: '已撤销', tone: 'neutral' };
  if (invite.expiresAt <= Date.now()) return { label: '已过期', tone: 'neutral' };
  return { label: '可用', tone: 'success' };
}

/** Invite-link history with revoke controls for still-usable codes. */
export default function InvitesSection({ invites, accounts, busy, onRevoke }: InvitesSectionProps) {
  return (
    <SectionCard title="邀请链接" padding="compact">
      <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
        一次性使用，7 天有效。创建后可随时撤销。
      </Typography>
      {invites.length === 0 ? (
        <EmptyState compact icon={<LinkRoundedIcon />} title="还没有创建邀请链接。" description="创建后会显示在这里，撤销记录也会保留。" />
      ) : (
        <Stack divider={<Divider flexItem />} sx={{ mt: 1 }}>
          {invites.map((invite) => {
            const status = inviteStatus(invite);
            return (
              <Box key={invite.id} sx={{ display: 'flex', alignItems: 'center', gap: 1, py: 1.25, flexWrap: 'wrap' }}>
                <Box sx={{ flex: 1, minWidth: 0 }}>
                  <Typography variant="body2" className="md-tabular" sx={{ overflowWrap: 'anywhere' }}>
                    创建于 {formatDate(invite.createdAt)}，到期于 {formatDate(invite.expiresAt)}
                  </Typography>
                  <Typography variant="caption" color="text.secondary">
                    {invite.usedBy
                      ? `已被账号 ${accounts.find((account) => account.id === invite.usedBy)?.username ?? invite.usedBy} 使用`
                      : '尚未使用'}
                  </Typography>
                </Box>
                <StatusChip label={status.label} tone={status.tone} />
                {!invite.usedAt && !invite.revokedAt && invite.expiresAt > Date.now() && (
                  <Button size="small" color="error" disabled={busy !== null} onClick={() => onRevoke(invite.id)}>
                    撤销
                  </Button>
                )}
              </Box>
            );
          })}
        </Stack>
      )}
    </SectionCard>
  );
}
