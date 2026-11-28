import { useCallback, useEffect, useState } from 'react';
import { api, deleteJson, postJson } from '../../api';
import { errorMessage } from '../../errors';
import { useCopyToClipboard } from '../../hooks/useCopyToClipboard';
import type { AccountSummary, Invite } from '../../types';
import { formatBytes } from '../../util';

export type Pending = { kind: 'disable' | 'enable' | 'clear-passkeys' | 'role'; account: AccountSummary } | null;
export type QuotaEdit = { account: AccountSummary; value: string; error?: string };
export type TempPassword = { username: string; password: string };

export const BYTES_PER_MIB = 1024 ** 2;

export function formatUsage(account: AccountSummary): string {
  const limit = account.quotaBytes === null ? '不限额' : formatBytes(account.quotaBytes);
  return `${formatBytes(account.usage.bytes)} / ${limit}`;
}

/** Owns account/invite data, the shared busy/notice/error banner, and all admin account mutations. */
export function useAccountsAdmin() {
  const { copy } = useCopyToClipboard();
  const [accounts, setAccounts] = useState<AccountSummary[]>([]);
  const [invites, setInvites] = useState<Invite[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [pending, setPending] = useState<Pending>(null);
  const [quotaEdit, setQuotaEdit] = useState<QuotaEdit | null>(null);
  const [inviteLink, setInviteLink] = useState<string | null>(null);
  const [tempPassword, setTempPassword] = useState<TempPassword | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      const data = await api<{ accounts: AccountSummary[]; invites: Invite[] }>('/api/admin/accounts');
      setAccounts(data.accounts);
      setInvites(data.invites);
    } catch (cause) {
      setError(errorMessage(cause, '读取账号失败'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const createInvite = async () => {
    setBusy('invite');
    setError(null);
    setNotice(null);
    try {
      const invite = await postJson<Invite>('/api/admin/invites', {});
      if (invite.code) {
        const link = `${window.location.origin}/join?code=${encodeURIComponent(invite.code)}`;
        setInviteLink(link);
        setNotice((await copy(link)) ? '邀请链接已创建并复制到剪贴板。' : '邀请链接已创建，请手动复制。');
      }
      await load();
    } catch (cause) {
      setError(errorMessage(cause, '创建邀请失败'));
    } finally {
      setBusy(null);
    }
  };

  const revokeInvite = async (id: string) => {
    setBusy(`invite-${id}`);
    setError(null);
    try {
      await deleteJson(`/api/admin/invites/${encodeURIComponent(id)}`);
      await load();
      setNotice('邀请链接已撤销。');
    } catch (cause) {
      setError(errorMessage(cause, '撤销邀请失败'));
    } finally {
      setBusy(null);
    }
  };

  const act = async (account: AccountSummary, kind: 'disable' | 'enable' | 'clear-passkeys' | 'role') => {
    setBusy(`${kind}-${account.id}`);
    setError(null);
    setNotice(null);
    try {
      if (kind === 'role') {
        await postJson(`/api/admin/accounts/${encodeURIComponent(account.id)}/role`, {
          role: account.role === 'administrator' ? 'member' : 'administrator',
        });
        setNotice(account.role === 'administrator' ? '已降级为成员。' : '已提升为管理员。');
      } else {
        await postJson(`/api/admin/accounts/${encodeURIComponent(account.id)}/${kind}`);
        setNotice(kind === 'disable' ? '账号已禁用。' : kind === 'enable' ? '账号已启用。' : '已清除该账号的通行密钥。');
      }
      setPending(null);
      await load();
    } catch (cause) {
      setError(errorMessage(cause, '操作失败'));
    } finally {
      setBusy(null);
    }
  };

  const resetPassword = async (account: AccountSummary) => {
    setBusy(`reset-${account.id}`);
    setError(null);
    setNotice(null);
    try {
      const result = await postJson<{ password: string; username?: string }>(
        `/api/admin/accounts/${encodeURIComponent(account.id)}/reset-password`,
      );
      setTempPassword({ username: account.username, password: result.password });
      await load();
    } catch (cause) {
      setError(errorMessage(cause, '重置密码失败'));
    } finally {
      setBusy(null);
    }
  };

  const saveQuota = async () => {
    if (!quotaEdit || busy !== null) return;
    const { account, value } = quotaEdit;
    const input = value.trim();
    const quotaBytes = input ? Number(input) * BYTES_PER_MIB : null;
    if (quotaBytes !== null && (!Number.isSafeInteger(quotaBytes) || quotaBytes < 0)) {
      setQuotaEdit({ ...quotaEdit, error: '请输入可换算为非负整数字节的 MiB 数值。' });
      return;
    }
    setBusy(`quota-${account.id}`);
    setError(null);
    setNotice(null);
    try {
      const saved = await postJson<{ quotaBytes: number | null }>(`/api/admin/accounts/${encodeURIComponent(account.id)}/quota`, {
        quotaBytes,
      });
      setAccounts((current) => current.map((row) => (row.id === account.id ? { ...row, quotaBytes: saved.quotaBytes } : row)));
      setQuotaEdit(null);
      setNotice(`已更新「${account.username}」的容量限额。`);
    } catch (cause) {
      setQuotaEdit({ ...quotaEdit, error: errorMessage(cause, '保存容量限额失败。') });
    } finally {
      setBusy(null);
    }
  };

  return {
    accounts,
    invites,
    loading,
    error,
    setError,
    notice,
    setNotice,
    busy,
    load,
    pending,
    setPending,
    quotaEdit,
    setQuotaEdit,
    inviteLink,
    setInviteLink,
    tempPassword,
    setTempPassword,
    createInvite,
    revokeInvite,
    act,
    resetPassword,
    saveQuota,
  };
}
