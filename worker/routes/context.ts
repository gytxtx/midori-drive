import type { Account } from '../accounts';
import type { Space } from '../r2';
import type { Env } from '../types';

/** Everything a route handler needs after the private-space gate has run. */
export type RouteContext = {
  request: Request;
  env: Env;
  ctx: ExecutionContext;
  url: URL;
  ip: string;
  space: Space;
  pathname: string;
  privateOwner: Account | undefined;
};
