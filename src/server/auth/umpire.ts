import type { Context } from 'hono';
import type { AuthConfig } from './middleware.js';
import {
  base64UrlDecode,
  base64UrlEncode,
  constantTimeEqual,
  isPinConfigured,
  parseCookieHeader,
  sha256Bytes,
} from './pin.js';

const encoder = new TextEncoder();
const decoder = new TextDecoder();

export const UMPIRE_COOKIE_NAME = 'brm_umpire';
export const UMPIRE_COOKIE_MAX_AGE_SECONDS = 28800; // 8 hours
const UMPIRE_DOMAIN_SALT = 'brm-umpire-cookie-v1:';

export interface UmpireCookiePayload {
  v: 1;
  role: 'umpire';
  sid: string;
  court: number;
  pv: number;
  exp: number;
  nonce: string;
}

export interface VerifiedUmpireCookie {
  sid: string;
  court: number;
  pv: number;
}

function bytesToHex(bytes: Uint8Array): string {
  let hex = '';
  for (let i = 0; i < bytes.length; i += 1) {
    hex += bytes[i].toString(16).padStart(2, '0');
  }
  return hex;
}

async function importUmpireHmacKey(
  hostPin?: string,
  sessionSecret?: string,
): Promise<CryptoKey | null> {
  const secretSource =
    typeof sessionSecret === 'string' && sessionSecret.length > 0
      ? sessionSecret
      : isPinConfigured(hostPin)
        ? hostPin.trim()
        : null;

  if (!secretSource) {
    return null;
  }

  // Always apply umpire-specific domain salt so brm_umpire and brm_host keys are strictly disjoint.
  const rawMaterial = await sha256Bytes(`${UMPIRE_DOMAIN_SALT}${secretSource}`);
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

/**
 * Generates a cryptographically random 4-digit PIN ('0000'..'9999')
 * using rejection sampling over Uint16 to eliminate modulo bias.
 */
export function generateRandomUmpirePin(): string {
  const buf = new Uint16Array(1);
  while (true) {
    crypto.getRandomValues(buf);
    if (buf[0] < 60_000) {
      return String(buf[0] % 10_000).padStart(4, '0');
    }
  }
}

export function generateUmpirePinSalt(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return base64UrlEncode(bytes);
}

export async function hashUmpirePin(pin: string, salt: string): Promise<string> {
  const digest = await sha256Bytes(`${salt}:${pin}`);
  return bytesToHex(digest);
}

export async function verifyUmpirePin(
  pin: string,
  salt: string,
  expectedHash: string,
): Promise<boolean> {
  if (!pin || !salt || !expectedHash) return false;
  const actualHash = await hashUmpirePin(pin, salt);
  return constantTimeEqual(encoder.encode(actualHash), encoder.encode(expectedHash));
}

export async function createUmpireCookieValue(params: {
  sid: string;
  court: number;
  pv: number;
  hostPin?: string;
  sessionSecret?: string;
  nowMs?: number;
}): Promise<string | null> {
  const key = await importUmpireHmacKey(params.hostPin, params.sessionSecret);
  if (!key) return null;

  const nowMs = params.nowMs ?? Date.now();
  const nonceBytes = new Uint8Array(16);
  crypto.getRandomValues(nonceBytes);

  const payload: UmpireCookiePayload = {
    v: 1,
    role: 'umpire',
    sid: params.sid,
    court: params.court,
    pv: params.pv,
    exp: Math.floor(nowMs / 1000) + UMPIRE_COOKIE_MAX_AGE_SECONDS,
    nonce: base64UrlEncode(nonceBytes),
  };

  const payloadB64 = base64UrlEncode(encoder.encode(JSON.stringify(payload)));
  const sig = await signPayload(payloadB64, key);
  return `${payloadB64}.${base64UrlEncode(sig)}`;
}

export async function verifyUmpireCookieValue(
  cookieValue: string,
  hostPin?: string,
  sessionSecret?: string,
  nowMs = Date.now(),
): Promise<VerifiedUmpireCookie | null> {
  if (!cookieValue || typeof cookieValue !== 'string') return null;
  const parts = cookieValue.split('.');
  if (parts.length !== 2 || !parts[0] || !parts[1]) return null;

  const [payloadB64, sigB64] = parts;
  const providedSig = base64UrlDecode(sigB64);
  if (!providedSig || providedSig.length !== 32) return null;

  const key = await importUmpireHmacKey(hostPin, sessionSecret);
  if (!key) return null;

  const expectedSig = await signPayload(payloadB64, key);
  const expectedSigB64 = base64UrlEncode(expectedSig);
  if (
    !constantTimeEqual(providedSig, expectedSig) ||
    !constantTimeEqual(encoder.encode(sigB64), encoder.encode(expectedSigB64))
  ) {
    return null;
  }

  const payloadBytes = base64UrlDecode(payloadB64);
  if (!payloadBytes) return null;

  try {
    const parsed = JSON.parse(decoder.decode(payloadBytes)) as Partial<UmpireCookiePayload>;
    if (parsed.v !== 1) return null;
    if (parsed.role !== 'umpire') return null;
    if (typeof parsed.sid !== 'string' || parsed.sid.trim().length === 0) return null;
    if (
      typeof parsed.court !== 'number' ||
      !Number.isInteger(parsed.court) ||
      parsed.court < 1 ||
      parsed.court > 6
    ) {
      return null;
    }
    if (
      typeof parsed.pv !== 'number' ||
      !Number.isSafeInteger(parsed.pv) ||
      parsed.pv < 0
    ) {
      return null;
    }
    if (typeof parsed.exp !== 'number' || !Number.isFinite(parsed.exp)) return null;
    if (typeof parsed.nonce !== 'string' || parsed.nonce.length === 0) return null;
    if (parsed.exp <= Math.floor(nowMs / 1000)) return null;

    return {
      sid: parsed.sid,
      court: parsed.court,
      pv: parsed.pv,
    };
  } catch {
    return null;
  }
}

export async function resolveUmpireCookie(
  c: Context,
  config: AuthConfig,
): Promise<VerifiedUmpireCookie | null> {
  const cookies = parseCookieHeader(c.req.header('cookie'));
  const token = cookies.get(UMPIRE_COOKIE_NAME);
  if (!token) return null;
  const nowMs = config.now ? config.now() : Date.now();
  return verifyUmpireCookieValue(token, config.hostPin, config.sessionSecret, nowMs);
}

export function buildUmpireSetCookieHeader(value: string, isSecure: boolean): string {
  const parts = [
    `${UMPIRE_COOKIE_NAME}=${value}`,
    'HttpOnly',
    'SameSite=Lax',
    'Path=/',
    `Max-Age=${UMPIRE_COOKIE_MAX_AGE_SECONDS}`,
  ];
  if (isSecure) {
    parts.push('Secure');
  }
  return parts.join('; ');
}

export function buildUmpireClearCookieHeader(isSecure: boolean): string {
  const parts = [
    `${UMPIRE_COOKIE_NAME}=`,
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

export function buildUmpireUnlockRateLimitKey(clientIp: string, sessionId: string): string {
  return `umpire:${clientIp}:${sessionId}`;
}
