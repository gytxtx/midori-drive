import { apiRoutes } from '../../shared/api';
import { b64uToBuffer, bufferToB64u } from '../../shared/base64url';
import { postJson } from './api';

export function passkeysSupported(): boolean {
  return typeof window !== 'undefined' && typeof PublicKeyCredential !== 'undefined';
}

interface OptionsResponse {
  options: Record<string, unknown>;
}

export async function registerPasskey(label: string): Promise<void> {
  const { options } = await postJson<OptionsResponse>(apiRoutes.accountPasskeyChallenges);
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

  await postJson(apiRoutes.accountPasskeyRegistrations, {
    id: credential.id,
    rawId: bufferToB64u(credential.rawId),
    label,
    response: {
      clientDataJSON: bufferToB64u(response.clientDataJSON),
      attestationObject: bufferToB64u(response.attestationObject),
    },
  });
}

export async function loginWithPasskey(username: string): Promise<void> {
  const { options } = await postJson<OptionsResponse>(apiRoutes.authPasskeyChallenges, { username });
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

  await postJson(apiRoutes.authPasskeyVerifications, {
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
