import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDriveHarness, type DriveHarness } from '../../helpers/drive';

function credential(id: string, accountId: string) {
  return {
    id,
    accountId,
    jwk: { kty: 'EC', crv: 'P-256', x: 'x', y: 'y' },
    alg: -7,
    signCount: 0,
    createdAt: new Date().toISOString(),
    label: '测试密钥',
  };
}

describe('WebAuthn credential storage', () => {
  let drive: DriveHarness;

  beforeAll(async () => {
    drive = await createDriveHarness();
    await drive.login();
  });

  afterAll(async () => {
    await drive.dispose();
  });

  it('migrates legacy credentials for every account and keeps them after restart', async () => {
    const ownerCredential = credential('legacy-owner', 'owner');
    const memberCredential = credential('legacy-member', 'member');
    delete (ownerCredential as { accountId?: string }).accountId;
    await drive.seedLegacyPasskeys({
      'passkeys:index': ['legacy-owner'],
      'passkeys:index:member': ['legacy-member'],
      'passkey:legacy-owner': ownerCredential,
      'passkey:legacy-member': memberCredential,
    });

    expect(await drive.listPasskeys('owner')).toEqual([{ ...ownerCredential, accountId: 'owner' }]);
    expect(await drive.listPasskeys('member')).toEqual([memberCredential]);
    await drive.restartDriveState();
    expect(await drive.listPasskeys('owner')).toEqual([{ ...ownerCredential, accountId: 'owner' }]);
    expect(await drive.savePasskey(credential('legacy-owner', 'member'))).toBe(false);
  });

  it('allows only one concurrent registration for a client-chosen credential id', async () => {
    const results = await Promise.all([
      drive.savePasskey(credential('concurrent-id', 'owner')),
      drive.savePasskey(credential('concurrent-id', 'member')),
    ]);
    expect(results.filter(Boolean)).toHaveLength(1);
    expect(await drive.listPasskeys('owner')).not.toContainEqual(expect.objectContaining({ id: 'concurrent-id', accountId: 'member' }));
    expect(await drive.listPasskeys('member')).not.toContainEqual(expect.objectContaining({ id: 'concurrent-id', accountId: 'owner' }));
  });
});
