import { createApp, type ClientIpResolver } from './app.js';
import { HSTS_HEADER_VALUE, PERMISSIONS_POLICY } from './auth/middleware.js';
import { isHttpsRequest } from './auth/pin.js';
import { extractClientIp, SlidingWindowRateLimiter } from './auth/rate-limit.js';
import { D1Adapter, type D1DatabaseLike } from './db/d1-adapter.js';

export interface AssetsFetcherLike {
  fetch(request: Request): Promise<Response>;
}

export interface WorkerEnv {
  DB: D1DatabaseLike;
  HOST_PIN?: string;
  SESSION_SECRET?: string;
  ASSETS?: AssetsFetcherLike;
}

const HTML_CSP =
  "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'self'";

const isolateRateLimiter = new SlidingWindowRateLimiter();

// On Cloudflare Workers, trust ONLY cf-connecting-ip (ignore x-forwarded-for / x-real-ip)
export const cloudflareClientIpResolver: ClientIpResolver = (c) =>
  extractClientIp(c.req.raw.headers, { trustMode: 'cloudflare' });

function applyStaticSecurityHeaders(response: Response, request: Request): Response {
  const headers = new Headers(response.headers);
  headers.set('X-Content-Type-Options', 'nosniff');
  headers.set('X-Frame-Options', 'DENY');
  headers.set('Referrer-Policy', 'no-referrer');
  headers.set('Permissions-Policy', PERMISSIONS_POLICY);
  if (isHttpsRequest(request.url, request.headers.get('x-forwarded-proto'), true)) {
    headers.set('Strict-Transport-Security', HSTS_HEADER_VALUE);
  }
  const contentType = headers.get('content-type') ?? '';
  if (contentType.includes('text/html')) {
    headers.set('Content-Security-Policy', HTML_CSP);
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

export default {
  async fetch(request: Request, env: WorkerEnv): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname.startsWith('/api')) {
      const db = new D1Adapter(env.DB);
      const app = createApp({
        db,
        hostPin: env.HOST_PIN,
        sessionSecret: env.SESSION_SECRET,
        rateLimiter: isolateRateLimiter,
        trustProxy: true,
        clientIpResolver: cloudflareClientIpResolver,
      });
      return app.fetch(request);
    }

    if (env.ASSETS) {
      const assetRes = await env.ASSETS.fetch(request);
      if (assetRes.status !== 404) {
        return applyStaticSecurityHeaders(assetRes, request);
      }
      // SPA fallback to index.html for client-side routes
      if (request.method === 'GET' && !url.pathname.includes('.')) {
        const indexUrl = new URL('/index.html', url.origin);
        const indexRes = await env.ASSETS.fetch(new Request(indexUrl.toString(), request));
        if (indexRes.ok) {
          return applyStaticSecurityHeaders(indexRes, request);
        }
      }
      return applyStaticSecurityHeaders(assetRes, request);
    }

    const fallbackHeaders: Record<string, string> = {
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'DENY',
      'Referrer-Policy': 'no-referrer',
      'Permissions-Policy': PERMISSIONS_POLICY,
    };
    if (isHttpsRequest(request.url, request.headers.get('x-forwarded-proto'), true)) {
      fallbackHeaders['Strict-Transport-Security'] = HSTS_HEADER_VALUE;
    }

    return new Response('Not Found', {
      status: 404,
      headers: fallbackHeaders,
    });
  },
};
