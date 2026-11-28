import { api, postJson } from './api';

export function b64uToBuffer(value: string): ArrayBuffer {
  const normalized = value.replace(/-/g, '+').replace(/_/g, '/');
  const pad = normalized.length % 4 === 0 ? '' : '='.repeat(4 - (normalized.length % 4));
  const bin = atob(normalized + pad);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
  return out.buffer;
}

export function bufferToB64u(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 1) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function passkeysSupported(): boolean {
  return typeof window !== 'undefined' && typeof PublicKeyCredential !== 'undefined';
}

interface OptionsResponse {
  options: Record<string, unknown>;
}

export async function registerPasskey(label: string): Promise<void> {
  const { options } = await postJson<OptionsResponse>('/api/admin/passkey/register/options');
  const publicKey = {
    ...options,
    challenge: b64uToBuffer(String(options.challenge)),
    user: {
      ...(options.user as Record<string, unknown>),
      id: b64uToBuffer(String((options.user as Record<string, unknown>).id)),
    },
    excludeCredentials: ((options.excludeCredentials as Array<{ id: string }> | undefined) ?? []).map((item) => ({
      ...item,
      id: b64uToBuffer(item.id),
    })),
  } as PublicKeyCredentialCreationOptions;

  const credential = (await navigator.credentials.create({ publicKey })) as PublicKeyCredential | null;
  if (!credential) throw new Error('未创建通行密钥');
  const response = credential.response as AuthenticatorAttestationResponse;

  await postJson('/api/admin/passkey/register/verify', {
    id: credential.id,
    rawId: bufferToB64u(credential.rawId),
    label,
    response: {
      clientDataJSON: bufferToB64u(response.clientDataJSON),
      attestationObject: bufferToB64u(response.attestationObject),
    },
  });
}

export async function loginWithPasskey(): Promise<void> {
  const { options } = await postJson<OptionsResponse>('/api/admin/passkey/login/options');
  const publicKey = {
    ...options,
    challenge: b64uToBuffer(String(options.challenge)),
    allowCredentials: ((options.allowCredentials as Array<{ id: string }> | undefined) ?? []).map((item) => ({
      ...item,
      id: b64uToBuffer(item.id),
    })),
  } as PublicKeyCredentialRequestOptions;

  const credential = (await navigator.credentials.get({ publicKey })) as PublicKeyCredential | null;
  if (!credential) throw new Error('未获取通行密钥');
  const response = credential.response as AuthenticatorAssertionResponse;

  await postJson('/api/admin/passkey/login/verify', {
    id: credential.id,
    rawId: bufferToB64u(credential.rawId),
    response: {
      clientDataJSON: bufferToB64u(response.clientDataJSON),
      authenticatorData: bufferToB64u(response.authenticatorData),
      signature: bufferToB64u(response.signature),
      userHandle: response.userHandle ? bufferToB64u(response.userHandle) : null,
    },
  });
}

export async function listPasskeys(): Promise<Array<{ id: string; label: string; createdAt: string }>> {
  const session = await api<{ passkeys?: Array<{ id: string; label: string; createdAt: string }> }>(
    '/api/admin/session',
  );
  return session.passkeys ?? [];
}
