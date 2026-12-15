import type { Context, MiddlewareHandler } from 'hono';
import { AppError } from '../../shared/types.js';

export const AUTH_UNLOCK_MAX_BYTES = 4 * 1024; // 4 KB
export const API_JSON_MAX_BYTES = 256 * 1024; // 256 KB

const METHODS_WITHOUT_BODY = new Set(['GET', 'HEAD', 'OPTIONS']);

function parseDeclaredContentLength(headers: Headers): number | null {
  const raw = headers.get('content-length');
  if (raw === null) return null;
  const trimmed = raw.trim();
  if (trimmed.length === 0) return null;
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
}

/**
 * Reads a Fetch Request body strictly bounded by `maxBytes`.
 * - Fast-rejects via `Content-Length` if it exceeds `maxBytes`.
 * - Streams via `ReadableStream.getReader()` chunk-by-chunk, immediately cancelling
 *   the reader and throwing HTTP 413 `PAYLOAD_TOO_LARGE` as soon as cumulative bytes
 *   exceed `maxBytes` (never buffering unbounded data).
 */
export async function readBoundedBody(
  request: Request,
  maxBytes: number,
  errorMessage = `Request body exceeds the ${maxBytes} byte limit.`,
): Promise<Uint8Array<ArrayBuffer>> {
  const declaredSize = parseDeclaredContentLength(request.headers);
  if (declaredSize !== null && declaredSize > maxBytes) {
    if (request.body) {
      try {
        await request.body.cancel();
      } catch {
        // Ignore stream cancellation errors
      }
    }
    throw new AppError(413, 'PAYLOAD_TOO_LARGE', errorMessage, {
      maxBytes,
    });
  }

  if (!request.body) {
    return new Uint8Array(0);
  }

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value || value.byteLength === 0) continue;

      totalBytes += value.byteLength;
      if (totalBytes > maxBytes) {
        try {
          await reader.cancel();
        } catch {
          // Ignore stream cancellation errors
        }
        throw new AppError(413, 'PAYLOAD_TOO_LARGE', errorMessage, {
          maxBytes,
          actualBytes: totalBytes,
        });
      }
      chunks.push(value);
    }
  } finally {
    try {
      reader.releaseLock();
    } catch {
      // Ignore if lock was already released
    }
  }

  const combined = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return combined;
}

export interface BodyLimitMiddlewareOptions {
  maxBytes: number;
  errorMessage?: string;
  skip?: (c: Context) => boolean;
}

/**
 * Hono middleware enforcing a strict byte cap on request bodies via both
 * `Content-Length` and streaming byte count, then re-attaching the bounded
 * bytes so downstream `c.req.json()` / `c.req.text()` handlers work seamlessly.
 */
export function bodyLimitMiddleware(options: BodyLimitMiddlewareOptions): MiddlewareHandler {
  const { maxBytes, errorMessage, skip } = options;

  return async (c, next) => {
    if (skip?.(c)) {
      return next();
    }
    if (METHODS_WITHOUT_BODY.has(c.req.method.toUpperCase())) {
      return next();
    }

    const raw = c.req.raw;
    const declaredSize = parseDeclaredContentLength(raw.headers);
    if (declaredSize !== null && declaredSize > maxBytes) {
      if (raw.body) {
        try {
          await raw.body.cancel();
        } catch {
          // Ignore stream cancellation errors
        }
      }
      throw new AppError(
        413,
        'PAYLOAD_TOO_LARGE',
        errorMessage ?? `Request body exceeds the ${maxBytes} byte limit.`,
        { maxBytes },
      );
    }

    if (!raw.body) {
      return next();
    }

    const bytes = await readBoundedBody(raw, maxBytes, errorMessage);
    const nextHeaders = new Headers(raw.headers);
    nextHeaders.delete('transfer-encoding');
    nextHeaders.set('content-length', String(bytes.byteLength));

    c.req.raw = new Request(raw.url, {
      method: raw.method,
      headers: nextHeaders,
      body: bytes.byteLength > 0 ? bytes : undefined,
    });

    return next();
  };
}
