const encoder = new TextEncoder();
const decoder = new TextDecoder();

export const HOST_COOKIE_NAME = 'brm_host';
export const HOST_COOKIE_MAX_AGE_SECONDS = 43200; // 12 hours
const DOMAIN_SALT = 'brm-host-cookie-v1:';

export function isPinConfigured(hostPin: string | undefined | null): hostPin is string {
  return typeof hostPin === 'string' && hostPin.trim().length >= 4;
}

export function constantTimeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a[i] ^ b[i];
  }
  return diff === 0;
}

export async function sha256Bytes(input: string): Promise<Uint8Array<ArrayBuffer>> {
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(input));
  return new Uint8Array(digest);
}

export async function verifyPinConstantTime(
  submittedPin: string,
  configuredPin: string,
): Promise<boolean> {
  const [submittedHash, configuredHash] = await Promise.all([
    sha256Bytes(submittedPin),
    sha256Bytes(configuredPin),
  ]);
  return constantTimeEqual(submittedHash, configuredHash);
}

export function base64UrlEncode(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

export function base64UrlDecode(str: string): Uint8Array | null {
  if (!/^[A-Za-z0-9_-]+$/.test(str)) return null;
  const padded = str + '='.repeat((4 - (str.length % 4)) % 4);
  const base64 = padded.replace(/-/g, '+').replace(/_/g, '/');
  try {
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  } catch {
    return null;
  }
}

async function importHmacKey(hostPin: string, sessionSecret?: string): Promise<CryptoKey> {
  const rawMaterial =
    typeof sessionSecret === 'string' && sessionSecret.length > 0
      ? await sha256Bytes(sessionSecret)
      : await sha256Bytes(`${DOMAIN_SALT}${hostPin}`);

  return crypto.subtle.importKey(
    'raw',
    rawMaterial,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
}

async function signPayload(payloadB64: string, key: CryptoKey): Promise<Uint8Array> {
  const sig = await crypto.subtle.sign('HMAC', key, encoder.encode(payloadB64));
  return new Uint8Array(sig);
}

interface HostCookiePayload {
  v: 1;
  exp: number;
  nonce: string;
}

export async function createHostCookieValue(
  hostPin: string,
  sessionSecret?: string,
  nowMs = Date.now(),
): Promise<string> {
  const nonceBytes = new Uint8Array(16);
  crypto.getRandomValues(nonceBytes);
  const payload: HostCookiePayload = {
    v: 1,
    exp: Math.floor(nowMs / 1000) + HOST_COOKIE_MAX_AGE_SECONDS,
    nonce: base64UrlEncode(nonceBytes),
  };
  const payloadB64 = base64UrlEncode(encoder.encode(JSON.stringify(payload)));
  const key = await importHmacKey(hostPin, sessionSecret);
  const sig = await signPayload(payloadB64, key);
  return `${payloadB64}.${base64UrlEncode(sig)}`;
}

export async function verifyHostCookieValue(
  cookieValue: string,
  hostPin: string,
  sessionSecret?: string,
  nowMs = Date.now(),
): Promise<boolean> {
  if (!cookieValue || typeof cookieValue !== 'string') return false;
  const parts = cookieValue.split('.');
  if (parts.length !== 2 || !parts[0] || !parts[1]) return false;

  const [payloadB64, sigB64] = parts;
  const providedSig = base64UrlDecode(sigB64);
  if (!providedSig || providedSig.length !== 32) return false;

  const key = await importHmacKey(hostPin, sessionSecret);
  const expectedSig = await signPayload(payloadB64, key);
  const expectedSigB64 = base64UrlEncode(expectedSig);
  if (
    !constantTimeEqual(providedSig, expectedSig) ||
    !constantTimeEqual(encoder.encode(sigB64), encoder.encode(expectedSigB64))
  ) {
    return false;
  }

  const payloadBytes = base64UrlDecode(payloadB64);
  if (!payloadBytes) return false;

  try {
    const parsed = JSON.parse(decoder.decode(payloadBytes)) as Partial<HostCookiePayload>;
    if (parsed.v !== 1) return false;
    if (typeof parsed.exp !== 'number' || !Number.isFinite(parsed.exp)) return false;
    if (typeof parsed.nonce !== 'string' || parsed.nonce.length === 0) return false;
    return parsed.exp > Math.floor(nowMs / 1000);
  } catch {
    return false;
  }
}

export function parseCookieHeader(cookieHeader: string | undefined): Map<string, string> {
  const map = new Map<string, string>();
  if (!cookieHeader) return map;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const name = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (name) {
      map.set(name, val);
    }
  }
  return map;
}

export function buildHostSetCookieHeader(value: string, isSecure: boolean): string {
  const parts = [
    `${HOST_COOKIE_NAME}=${value}`,
    'HttpOnly',
    'SameSite=Lax',
    'Path=/',
    `Max-Age=${HOST_COOKIE_MAX_AGE_SECONDS}`,
  ];
  if (isSecure) {
    parts.push('Secure');
  }
  return parts.join('; ');
}

export function buildHostClearCookieHeader(isSecure: boolean): string {
  const parts = [
    `${HOST_COOKIE_NAME}=`,
    'HttpOnly',
    'SameSite=Lax',
    'Path=/',
    'Max-Age=0',
  ];
  if (isSecure) {
    parts.push('Secure');
  }
  return parts.join('; ');
}

export function isHttpsRequest(
  requestUrl: string,
  forwardedProto?: string | null,
  trustProxy = false,
): boolean {
  if (trustProxy && forwardedProto) {
    const first = forwardedProto.split(',')[0]?.trim().toLowerCase();
    if (first === 'https') return true;
    if (first === 'http') return false;
  }
  try {
    return new URL(requestUrl).protocol === 'https:';
  } catch {
    return false;
  }
}
