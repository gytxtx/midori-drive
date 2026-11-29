export class ApiError extends Error {
  status: number;
  code: string;
  detail?: { version?: string };

  constructor(status: number, code: string, message?: string, detail?: { version?: string }) {
    super(message ?? code);
    this.status = status;
    this.code = code;
    this.detail = detail;
  }
}

export async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (init.body && !headers.has('content-type')) headers.set('content-type', 'application/json');
  const response = await fetch(path, { credentials: 'same-origin', ...init, headers });
  if (!response.ok) {
    let code = response.statusText || 'ERROR';
    let message: string | undefined;
    let detail: { version?: string } | undefined;
    try {
      const body = (await response.json()) as { error?: string; message?: string; version?: string };
      code = body.error ?? code;
      message = body.message;
      detail = body;
    } catch {
      /* ignore */
    }
    if (response.status === 401 && code === 'UNAUTHORIZED') window.dispatchEvent(new Event('md-session-expired'));
    if (response.status === 403 && code === 'PASSWORD_CHANGE_REQUIRED') {
      window.dispatchEvent(new Event('md-password-change-required'));
    }
    throw new ApiError(response.status, code, message, detail);
  }
  if (response.status === 204) return undefined as T;
  const text = await response.text();
  return (text ? JSON.parse(text) : undefined) as T;
}

export function postJson<T>(path: string, body?: unknown): Promise<T> {
  return api<T>(path, { method: 'POST', body: body === undefined ? undefined : JSON.stringify(body) });
}

export function putJson<T>(path: string, body?: unknown): Promise<T> {
  return api<T>(path, { method: 'PUT', body: body === undefined ? undefined : JSON.stringify(body) });
}

export function deleteJson<T>(path: string, body?: unknown): Promise<T> {
  return api<T>(path, { method: 'DELETE', body: body === undefined ? undefined : JSON.stringify(body) });
}
