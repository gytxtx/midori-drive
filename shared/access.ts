export type AccountRole = 'administrator' | 'member';

export type Permission =
  | 'private:read'
  | 'private:upload'
  | 'private:manage'
  | 'public:upload'
  | 'public:manage'
  | 'shares:manage'
  | 'publish:manage'
  | 'passkeys:manage'
  | 'shortcuts:manage'
  | 'storage:manage'
  | 'accounts:manage';

const rolePermissions = {
  administrator: [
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
  ],
  member: [
    'private:read',
    'private:upload',
    'private:manage',
    'shares:manage',
    'passkeys:manage',
    'shortcuts:manage',
  ],
} satisfies Record<AccountRole, Permission[]>;

export function permissionsForRole(role: AccountRole): readonly Permission[] {
  return rolePermissions[role];
}
