import type { Context, MiddlewareHandler } from 'hono';
import { AppError } from '../../shared/types.js';
import {
  HOST_COOKIE_NAME,
  isHttpsRequest,
  isPinConfigured,
  parseCookieHeader,
  verifyHostCookieValue,
} from './pin.js';

export const PERMISSIONS_POLICY = 'camera=(), microphone=(), geolocation=(), payment=()';
export const HSTS_HEADER_VALUE = 'max-age=31536000; includeSubDomains';

export interface AuthConfig {
  hostPin?: string;
  sessionSecret?: string;
  now?: () => number;
  trustProxy?: boolean;
}

export function securityHeadersMiddleware(options?: { trustProxy?: boolean }): MiddlewareHandler {
  const trustProxy = options?.trustProxy === true;
  return async (c, next) => {
    await next();
    c.header('X-Content-Type-Options', 'nosniff');
    c.header('X-Frame-Options', 'DENY');
    c.header('Referrer-Policy', 'no-referrer');
    c.header('Permissions-Policy', PERMISSIONS_POLICY);
    if (isHttpsRequest(c.req.url, c.req.header('x-forwarded-proto'), trustProxy)) {
      c.header('Strict-Transport-Security', HSTS_HEADER_VALUE);
    }
  };
}

export async function isRequestHostAuthenticated(c: Context, config: AuthConfig): Promise<boolean> {
  if (!isPinConfigured(config.hostPin)) return false;
  const cookies = parseCookieHeader(c.req.header('cookie'));
  const token = cookies.get(HOST_COOKIE_NAME);
  if (!token) return false;
  const nowMs = config.now ? config.now() : Date.now();
  return verifyHostCookieValue(token, config.hostPin, config.sessionSecret, nowMs);
}

export function requireHostAuth(config: AuthConfig): MiddlewareHandler {
  return async (c, next) => {
    if (!isPinConfigured(config.hostPin)) {
      throw new AppError(
        503,
        'HOST_PIN_NOT_CONFIGURED',
        'Host PIN is not configured on the server (minimum 4 characters).',
      );
    }

    const authenticated = await isRequestHostAuthenticated(c, config);
    if (!authenticated) {
      throw new AppError(401, 'UNAUTHORIZED', 'Host authentication required.');
    }

    await next();
  };
}
