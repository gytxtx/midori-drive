import { createContext, useContext } from 'react';

/**
 * The account whose private tree is currently being viewed. Only administrators
 * can set this to another account; BrowsePage scopes all private API calls with it.
 */
export const AccountScopeContext = createContext<string | undefined>(undefined);

export function useAccountScope(): string | undefined {
  return useContext(AccountScopeContext);
}
