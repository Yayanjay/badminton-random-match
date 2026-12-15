import { Hono, type Context } from 'hono';
import { AppError, type AuthStatusResponse } from '../../shared/types.js';
import { isRequestHostAuthenticated, type AuthConfig } from '../auth/middleware.js';
import {
  buildHostClearCookieHeader,
  buildHostSetCookieHeader,
  createHostCookieValue,
  isHttpsRequest,
  isPinConfigured,
  verifyPinConstantTime,
} from '../auth/pin.js';
import { extractClientIp, type SlidingWindowRateLimiter } from '../auth/rate-limit.js';

export type ClientIpResolver = (c: Context) => string;

export function createAuthRoutes(deps: {
  authConfig: AuthConfig;
  rateLimiter: SlidingWindowRateLimiter;
  clientIpResolver?: ClientIpResolver;
}) {
  const routes = new Hono();
  const trustProxy = deps.authConfig.trustProxy === true;
  const resolveClientIp: ClientIpResolver =
    deps.clientIpResolver ??
    ((c) => extractClientIp(c.req.raw.headers, { trustMode: trustProxy ? 'proxy' : 'none' }));

  routes.use('*', async (c, next) => {
    await next();
    c.header('Cache-Control', 'no-store');
  });

  routes.get('/status', async (c) => {
    const pinConfigured = isPinConfigured(deps.authConfig.hostPin);
    const isHost = pinConfigured
      ? await isRequestHostAuthenticated(c, deps.authConfig)
      : false;
    const payload: AuthStatusResponse = { isHost, pinConfigured };
    return c.json(payload, 200);
  });

  routes.post('/unlock', async (c) => {
    const { hostPin, sessionSecret, now } = deps.authConfig;
    if (!isPinConfigured(hostPin)) {
      throw new AppError(
        503,
        'HOST_PIN_NOT_CONFIGURED',
        'Host PIN is not configured on the server (minimum 4 characters).',
      );
    }

    const nowMs = now ? now() : Date.now();
    const clientIp = resolveClientIp(c);
    const limitCheck = deps.rateLimiter.check(clientIp, nowMs);
    if (!limitCheck.allowed) {
      c.header('Retry-After', String(limitCheck.retryAfterSeconds));
      return c.json(
        {
          error: {
            code: 'RATE_LIMITED',
            message: 'Too many failed PIN attempts. Please try again later.',
            details: { retryAfterSeconds: limitCheck.retryAfterSeconds },
          },
        },
        429,
      );
    }

    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      throw new AppError(400, 'VALIDATION_ERROR', 'Invalid JSON body.');
    }

    if (
      typeof body !== 'object' ||
      body === null ||
      typeof (body as Record<string, unknown>).pin !== 'string'
    ) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Field "pin" must be a string.', {
        field: 'pin',
      });
    }

    const submittedPin = (body as { pin: string }).pin;
    const valid = await verifyPinConstantTime(submittedPin, hostPin);
    if (!valid) {
      deps.rateLimiter.recordFailure(clientIp, nowMs);
      throw new AppError(401, 'INVALID_PIN', 'Invalid host PIN.');
    }

    deps.rateLimiter.reset(clientIp);
    const cookieVal = await createHostCookieValue(hostPin, sessionSecret, nowMs);
    const secure = isHttpsRequest(c.req.url, c.req.header('x-forwarded-proto'), trustProxy);
    c.header('Set-Cookie', buildHostSetCookieHeader(cookieVal, secure));

    const payload: AuthStatusResponse = { isHost: true, pinConfigured: true };
    return c.json(payload, 200);
  });

  routes.post('/lock', (c) => {
    const secure = isHttpsRequest(c.req.url, c.req.header('x-forwarded-proto'), trustProxy);
    c.header('Set-Cookie', buildHostClearCookieHeader(secure));
    const pinConfigured = isPinConfigured(deps.authConfig.hostPin);
    const payload: AuthStatusResponse = { isHost: false, pinConfigured };
    return c.json(payload, 200);
  });

  return routes;
}
