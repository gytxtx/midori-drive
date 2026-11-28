export const PART_SIZE = 25 * 1024 * 1024;
export const MAX_PARTS = 10_000;
export const MAX_UPLOAD_BYTES = PART_SIZE * MAX_PARTS;
export const UPLOAD_TTL_SECONDS = 6 * 60 * 60;

export const LIST_LIMIT = { limit: 60, windowMs: 60_000 };
export const DOWNLOAD_LIMIT = { limit: 20, windowMs: 60_000 };
export const RANGE_LIMIT = { limit: 120, windowMs: 60_000 };
export const UPLOAD_LIMIT = { limit: 60, windowMs: 60_000 };
export const LOGIN_LIMIT = { limit: 5, windowMs: 60_000 };
export const USER_LOGIN_LIMIT = { limit: 10, windowMs: 60_000 };
export const JOIN_LIMIT = { limit: 5, windowMs: 60_000 };

export const encoder = new TextEncoder();
