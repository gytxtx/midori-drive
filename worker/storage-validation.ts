import type { S3Credentials } from './backends/s3';
import { HttpError } from './http';
import { type BackendConfig, type BackendKind, ROOT_MOUNT_NAME } from './mounts';
import { normalizeRel } from './paths';

export function backendIdentity(kind: BackendKind, config: BackendConfig): string {
  if (kind === 'r2') return `r2:${config.binding ?? ''}`;
  return `s3:${config.endpoint ?? ''}:${config.bucket ?? ''}`;
}

export function backendKind(value: BackendKind): BackendKind {
  if (value !== 'r2' && value !== 's3') throw new HttpError(400, 'BAD_BACKEND_CONFIG', '不支持的存储后端类型。');
  return value;
}

export function backendName(value: string): string {
  const name = String(value ?? '').trim();
  if (!name || name.length > 80) throw new HttpError(400, 'BAD_BACKEND_CONFIG', '后端名称不能为空且不能超过 80 个字符。');
  return name;
}

export function backendConfig(kind: BackendKind, input: BackendConfig): BackendConfig {
  if (kind === 'r2') {
    const binding = input?.binding;
    if (binding !== 'BUCKET' && binding !== 'PRIVATE_BUCKET') {
      throw new HttpError(400, 'BAD_BACKEND_CONFIG', 'R2 后端必须指定 BUCKET 或 PRIVATE_BUCKET。');
    }
    return { binding };
  }
  const endpoint = String(input?.endpoint ?? '')
    .trim()
    .replace(/\/+$/, '');
  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    throw new HttpError(400, 'BAD_BACKEND_CONFIG', '端点必须是有效的 URL。');
  }
  const loopback = url.hostname === 'localhost' || url.hostname === '127.0.0.1' || url.hostname === '[::1]';
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback)) {
    throw new HttpError(400, 'BAD_BACKEND_CONFIG', '端点必须使用 HTTPS（本地开发可用 localhost/127.0.0.1）。');
  }
  const region = String(input?.region ?? '').trim();
  if (!region || region.length > 64) throw new HttpError(400, 'BAD_BACKEND_CONFIG', '区域不能为空。');
  const bucket = String(input?.bucket ?? '').trim();
  if (!/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/i.test(bucket)) {
    throw new HttpError(400, 'BAD_BACKEND_CONFIG', '桶名称无效。');
  }
  const addressingMode = input?.addressingMode;
  if (addressingMode !== 'path' && addressingMode !== 'virtual-host') {
    throw new HttpError(400, 'BAD_BACKEND_CONFIG', '寻址方式必须是 path 或 virtual-host。');
  }
  return {
    endpoint,
    region,
    bucket,
    addressingMode,
    ...(typeof input.signPayload === 'boolean' ? { signPayload: input.signPayload } : {}),
  };
}

export function backendConnectionChanged(kind: BackendKind, before: BackendConfig, after: BackendConfig): boolean {
  if (kind === 'r2') return before.binding !== after.binding;
  return (
    before.endpoint !== after.endpoint ||
    before.region !== after.region ||
    before.bucket !== after.bucket ||
    before.addressingMode !== after.addressingMode
  );
}

export function s3Credentials(input: S3Credentials): S3Credentials {
  const accessKeyId = String(input?.accessKeyId ?? '').trim();
  const secretAccessKey = String(input?.secretAccessKey ?? '');
  const sessionToken = String(input?.sessionToken ?? '').trim();
  if (!accessKeyId || accessKeyId.length > 256 || !secretAccessKey || secretAccessKey.length > 512) {
    throw new HttpError(400, 'BAD_BACKEND_CONFIG', '访问密钥不完整。');
  }
  return { accessKeyId, secretAccessKey, ...(sessionToken ? { sessionToken } : {}) };
}

export function mountName(value: string): string {
  const name = String(value ?? '').trim();
  if (name === ROOT_MOUNT_NAME) return name;
  if (!name || name.length > 64 || name === '.' || name === '..') {
    throw new HttpError(400, 'BAD_MOUNT_NAME', '挂载名无效。');
  }
  if (/[/\\\u0000-\u001f]/.test(name)) throw new HttpError(400, 'BAD_MOUNT_NAME', '挂载名可为 /，其他名称不能包含斜杠或控制字符。');
  return name;
}

export function mountPrefix(value: string): string {
  const prefix = normalizeRel(String(value ?? '').replace(/^\/+/, ''));
  return prefix ? `${prefix}/` : '';
}
