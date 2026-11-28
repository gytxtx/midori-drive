import { describe, expect, it } from 'vitest';
import type { Permission } from '../../../shared/access';
import { hasPermission, privateUploadPrefix } from '../../../web/src/session';
import type { SessionInfo } from '../../../web/src/types';

function session(overrides: Partial<SessionInfo> = {}): SessionInfo {
  return {
    authenticated: true,
    id: 'account-1',
    username: 'alice',
    role: 'member',
    permissions: ['private:read', 'private:upload'],
    ...overrides,
  };
}

describe('hasPermission', () => {
  it('returns true for a granted permission on an authenticated session', () => {
    expect(hasPermission(session(), 'private:read')).toBe(true);
    expect(hasPermission(session(), 'private:upload')).toBe(true);
  });

  it('returns false for a permission the session lacks', () => {
    expect(hasPermission(session(), 'accounts:manage')).toBe(false);
    expect(hasPermission(session(), 'public:manage')).toBe(false);
  });

  it('denies everything when unauthenticated, even with permissions attached', () => {
    const signedOut = session({ authenticated: false, permissions: ['accounts:manage'] });
    expect(hasPermission(signedOut, 'accounts:manage')).toBe(false);
  });

  it('denies when the permissions array is missing', () => {
    const withoutPermissions = session({ permissions: undefined });
    expect(hasPermission(withoutPermissions, 'private:read')).toBe(false);
    expect(hasPermission({ authenticated: false }, 'private:read')).toBe(false);
  });

  it('handles an empty permissions array', () => {
    expect(hasPermission(session({ permissions: [] }), 'private:read')).toBe(false);
  });

  it('checks permissions exactly rather than by prefix or wildcard', () => {
    const permissions: Permission[] = ['private:read'];
    const limited = session({ permissions });
    expect(hasPermission(limited, 'private:read')).toBe(true);
    expect(hasPermission(limited, 'private:manage')).toBe(false);
    expect(hasPermission(limited, 'public:read' as Permission)).toBe(false);
  });

  it('grants administrator sessions their full permission list', () => {
    const admin = session({
      role: 'administrator',
      permissions: ['private:read', 'accounts:manage', 'storage:manage'],
    });
    expect(hasPermission(admin, 'accounts:manage')).toBe(true);
    expect(hasPermission(admin, 'storage:manage')).toBe(true);
  });
});

describe('privateUploadPrefix', () => {
  it('pins the storage key prefix used when clearing uploads on logout', () => {
    expect(privateUploadPrefix).toBe('md-private-upload:');
  });
});
