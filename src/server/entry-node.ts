import fs from 'node:fs';
import path from 'node:path';
import { serve } from '@hono/node-server';
import { Hono } from 'hono';
import { createApp } from './app.js';
import { createNodeClientIpResolver } from './auth/node-ip.js';
import { isPinConfigured } from './auth/pin.js';
import { runMigrations } from './db/migrate.js';
import { BetterSqliteAdapter } from './db/sqlite-adapter.js';

const HTML_CSP =
  "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'self'";

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.woff2': 'font/woff2',
};

function attachStaticAssetRoutes(app: Hono, staticDir: string): void {
  const resolvedRoot = path.resolve(staticDir);
  if (!fs.existsSync(resolvedRoot) || !fs.statSync(resolvedRoot).isDirectory()) {
    return;
  }

  app.get('*', (c) => {
    const reqPath = c.req.path;
    if (reqPath.startsWith('/api')) {
      return c.json(
        { error: { code: 'NOT_FOUND', message: 'API endpoint not found.' } },
        404,
      );
    }

    let decodedPath: string;
    try {
      decodedPath = decodeURIComponent(reqPath);
    } catch {
      return c.text('Bad Request', 400);
    }

    const relative = decodedPath === '/' ? 'index.html' : decodedPath.replace(/^\/+/, '');
    const candidate = path.resolve(resolvedRoot, relative);

    // Prevent directory traversal outside staticDir
    if (candidate !== resolvedRoot && !candidate.startsWith(resolvedRoot + path.sep)) {
      return c.text('Forbidden', 403);
    }

    let targetFile: string | null = null;
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
      targetFile = candidate;
    } else if (!path.extname(relative)) {
      const spaIndex = path.join(resolvedRoot, 'index.html');
      if (fs.existsSync(spaIndex) && fs.statSync(spaIndex).isFile()) {
        targetFile = spaIndex;
      }
    }

    if (!targetFile) {
      return c.text('Not Found', 404);
    }

    const ext = path.extname(targetFile).toLowerCase();
    const contentType = MIME_TYPES[ext] ?? 'application/octet-stream';
    const body = fs.readFileSync(targetFile);

    c.header('Content-Type', contentType);
    if (ext === '.html') {
      c.header('Content-Security-Policy', HTML_CSP);
      c.header('Cache-Control', 'no-cache');
    } else if (relative.startsWith('assets/')) {
      c.header('Cache-Control', 'public, max-age=31536000, immutable');
    }

    return c.body(body, 200);
  });
}

async function main(): Promise<void> {
  const port = Number(process.env.PORT || '3000');
  const dbPath = process.env.DB_PATH || './data/badminton.db';
  const hostPin = process.env.HOST_PIN;
  const sessionSecret = process.env.SESSION_SECRET;
  const trustProxy = process.env.TRUST_PROXY === 'true';
  const staticDir = process.env.STATIC_DIR || path.resolve(process.cwd(), 'dist/web');

  const db = new BetterSqliteAdapter(dbPath);
  const applied = await runMigrations(db);
  if (applied.length > 0) {
    console.log(`[db] Applied migrations: ${applied.join(', ')}`);
  }

  const app = createApp({
    db,
    hostPin,
    sessionSecret,
    trustProxy,
    clientIpResolver: createNodeClientIpResolver(trustProxy),
  });

  // Serve built frontend static assets only when present
  attachStaticAssetRoutes(app, staticDir);

  if (!isPinConfigured(hostPin)) {
    console.warn(
      '[auth] HOST_PIN is not configured (or shorter than 4 chars). Write routes will fail closed with 503.',
    );
  }

  const server = serve(
    {
      fetch: app.fetch,
      port: Number.isFinite(port) && port > 0 ? port : 3000,
      hostname: '0.0.0.0',
    },
    (info) => {
      console.log(`[server] Badminton Random Match API listening on http://0.0.0.0:${info.port}`);
    },
  );

  const shutdown = (signal: string) => {
    console.log(`[server] Received ${signal}, shutting down...`);
    server.close(() => {
      db.close();
      process.exit(0);
    });
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

main().catch((err: unknown) => {
  console.error('[server] Fatal startup error:', err);
  process.exit(1);
});
