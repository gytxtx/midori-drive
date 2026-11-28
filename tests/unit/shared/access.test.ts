import { describe, expect, it } from 'vitest';
import { permissionsForRole, type Permission } from '../../../shared/access';

const ALL_PERMISSIONS: Permission[] = [
  'private:read',
  'private:upload',
  'private:manage',
  'public:upload',
  'public:manage',
  'shares:manage',
  'publish:manage',
  'passkeys:manage',
  'shortcuts:manage',
  'storage:manage',
  'accounts:manage',
];

const MEMBER_PERMISSIONS: Permission[] = [
  'private:read',
  'private:upload',
  'private:manage',
  'shares:manage',
  'passkeys:manage',
  'shortcuts:manage',
];

describe('permissionsForRole', () => {
  it('grants every permission to administrators', () => {
    expect([...permissionsForRole('administrator')].sort()).toEqual([...ALL_PERMISSIONS].sort());
  });

  it('grants members the private and collaboration permissions', () => {
    expect([...permissionsForRole('member')].sort()).toEqual([...MEMBER_PERMISSIONS].sort());
  });

  it('keeps member permissions free of administrative rights', () => {
    const member = permissionsForRole('member');
    for (const permission of [
      'public:upload',
      'public:manage',
      'publish:manage',
      'storage:manage',
      'accounts:manage',
    ] satisfies Permission[]) {
      expect(member).not.toContain(permission);
    }
  });

  it('returns the same permission set on repeated calls', () => {
    expect(permissionsForRole('member')).toBe(permissionsForRole('member'));
    expect(permissionsForRole('administrator')).toBe(permissionsForRole('administrator'));
  });

  it('never reports duplicate permissions', () => {
    for (const role of ['administrator', 'member'] as const) {
      const permissions = permissionsForRole(role);
      expect(new Set(permissions).size).toBe(permissions.length);
    }
  });
});
