import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { serve, type ServerType } from '@hono/node-server';
import { afterEach, describe, expect, it } from 'vitest';
import { createApp, type ClientIpResolver } from '../src/server/app.js';
import { createNodeClientIpResolver } from '../src/server/auth/node-ip.js';
import { extractClientIp, SlidingWindowRateLimiter } from '../src/server/auth/rate-limit.js';
import { runMigrations } from '../src/server/db/migrate.js';
import { BetterSqliteAdapter } from '../src/server/db/sqlite-adapter.js';
import { cloudflareClientIpResolver } from '../src/server/entry-worker.js';
import { MAX_BACKUP_BYTES } from '../src/shared/validation.js';

interface RunningNodeServer {
  baseUrl: string;
  close: () => Promise<void>;
  resolvedIps: string[];
}

async function startNodeServer(opts: {
  trustProxy: boolean;
  hostPin?: string;
  dbPath: string;
}): Promise<RunningNodeServer> {
  const db = new BetterSqliteAdapter(opts.dbPath);
  await runMigrations(db);
  const resolvedIps: string[] = [];
  const baseResolver = createNodeClientIpResolver(opts.trustProxy);
  const spyingResolver: ClientIpResolver = (c) => {
    const ip = baseResolver(c);
    resolvedIps.push(ip);
    return ip;
  };

  const app = createApp({
    db,
    hostPin: opts.hostPin ?? '246810',
    sessionSecret: 'hardening-test-secret',
    rateLimiter: new SlidingWindowRateLimiter(),
    trustProxy: opts.trustProxy,
    clientIpResolver: spyingResolver,
  });

  const server: ServerType = await new Promise((resolve) => {
    const s = serve(
      {
        fetch: app.fetch,
        port: 0,
        hostname: '127.0.0.1',
      },
      () => resolve(s),
    );
  });

  const address = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${address.port}`;

  return {
    baseUrl,
    resolvedIps,
    close: async () => {
      await new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      });
      db.close();
    },
  };
}

async function createInMemoryApp(opts?: {
  hostPin?: string;
  trustProxy?: boolean;
  clientIpResolver?: ClientIpResolver;
}) {
  const db = new BetterSqliteAdapter(':memory:');
  await runMigrations(db);
  const app = createApp({
    db,
    hostPin: opts?.hostPin ?? '246810',
    sessionSecret: 'hardening-test-secret',
    rateLimiter: new SlidingWindowRateLimiter(),
    trustProxy: opts?.trustProxy ?? false,
    clientIpResolver: opts?.clientIpResolver,
  });
  return { app, db };
}

async function unlockCookie(app: ReturnType<typeof createApp>, pin = '246810'): Promise<string> {
  const res = await app.request('http://localhost/api/auth/unlock', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ pin }),
  });
  expect(res.status).toBe(200);
  const setCookie = res.headers.get('set-cookie') ?? '';
  return setCookie.split(';')[0] ?? '';
}

function makeCountingStream(options: {
  totalBytes: number;
  chunkBytes: number;
}): {
  stream: ReadableStream<Uint8Array>;
  getBytesProduced: () => number;
  wasCancelled: () => boolean;
} {
  let produced = 0;
  let cancelled = false;
  const fillByte = 0x20; // ASCII space

  const stream = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (produced >= options.totalBytes) {
        controller.close();
        return;
      }
      const nextSize = Math.min(options.chunkBytes, options.totalBytes - produced);
      const chunk = new Uint8Array(nextSize);
      chunk.fill(fillByte);
      produced += nextSize;
      controller.enqueue(chunk);
    },
    cancel() {
      cancelled = true;
    },
  });

  return {
    stream,
    getBytesProduced: () => produced,
    wasCancelled: () => cancelled,
  };
}

describe('Security Hardening (ZAY-39: SEC-01, SEC-02, SEC-03, SEC-05, SEC-06, full_schedule late joiner)', () => {
  const cleanupTasks: Array<() => Promise<void> | void> = [];

  afterEach(async () => {
    for (const task of cleanupTasks.splice(0).reverse()) {
      await task();
    }
  });

  describe('SEC-01: Rate-limit IP trust (Node socket, TRUST_PROXY, Cloudflare Workers)', () => {
    it('ignores spoofed X-Forwarded-For / CF-Connecting-IP / X-Real-IP on real Node server when TRUST_PROXY=false and resolves real socket IP', async () => {
      const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'brm-sec01-false-'));
      const dbPath = path.join(tmpDir, 'test.db');
      const running = await startNodeServer({ trustProxy: false, dbPath });
      cleanupTasks.push(async () => {
        await running.close();
        fs.rmSync(tmpDir, { recursive: true, force: true });
      });

      // 5 failed attempts with a different spoofed proxy header each time
      for (let i = 1; i <= 5; i += 1) {
        const res = await fetch(`${running.baseUrl}/api/auth/unlock`, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'x-forwarded-for': `198.51.100.${i}, 10.0.0.1`,
            'cf-connecting-ip': `203.0.113.${i}`,
            'x-real-ip': `192.0.2.${i}`,
          },
          body: JSON.stringify({ pin: 'wrong-pin' }),
        });
        expect(res.status).toBe(401);
        expect((await res.json()).error.code).toBe('INVALID_PIN');
      }

      // 6th attempt with yet another spoofed header AND correct PIN must still be 429
      const blocked = await fetch(`${running.baseUrl}/api/auth/unlock`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-forwarded-for': '198.51.100.99',
          'cf-connecting-ip': '203.0.113.99',
          'x-real-ip': '192.0.2.99',
        },
        body: JSON.stringify({ pin: '246810' }),
      });
      expect(blocked.status).toBe(429);
      expect(Number(blocked.headers.get('retry-after'))).toBeGreaterThan(0);
      expect((await blocked.json()).error.code).toBe('RATE_LIMITED');

      // Every request resolved to the real loopback socket address, never 'unknown'
      expect(running.resolvedIps).toHaveLength(6);
      for (const ip of running.resolvedIps) {
        expect(ip).toBe('127.0.0.1');
        expect(ip).not.toBe('unknown');
      }
    });

    it('keeps two distinct Node socket clients isolated instead of collapsing to unknown', async () => {
      const { app, db } = await createInMemoryApp({
        trustProxy: false,
        clientIpResolver: createNodeClientIpResolver(false),
      });
      cleanupTasks.push(() => db.close());

      const makeSocketEnv = (remoteAddress: string) => ({
        incoming: { socket: { remoteAddress } },
      });

      // Client A (198.51.100.11) exhausts 5 failed attempts with spoofed headers
      for (let i = 0; i < 5; i += 1) {
        const res = await app.fetch(
          new Request('http://localhost/api/auth/unlock', {
            method: 'POST',
            headers: {
              'content-type': 'application/json',
              'x-forwarded-for': `203.0.113.${i}`,
            },
            body: JSON.stringify({ pin: 'badpin' }),
          }),
          makeSocketEnv('198.51.100.11'),
        );
        expect(res.status).toBe(401);
      }

      // Client A is now blocked with 429
      const clientABlocked = await app.fetch(
        new Request('http://localhost/api/auth/unlock', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ pin: '246810' }),
        }),
        makeSocketEnv('198.51.100.11'),
      );
      expect(clientABlocked.status).toBe(429);

      // Client B (198.51.100.22) is unaffected and unlocks with 200
      const clientBOk = await app.fetch(
        new Request('http://localhost/api/auth/unlock', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ pin: '246810' }),
        }),
        makeSocketEnv('198.51.100.22'),
      );
      expect(clientBOk.status).toBe(200);
    });

    it('honors X-Forwarded-For (first entry) and X-Real-IP on real Node server when TRUST_PROXY=true', async () => {
      const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'brm-sec01-true-'));
      const dbPath = path.join(tmpDir, 'test.db');
      const running = await startNodeServer({ trustProxy: true, dbPath });
      cleanupTasks.push(async () => {
        await running.close();
        fs.rmSync(tmpDir, { recursive: true, force: true });
      });

      // 5 wrong PINs from proxied client 203.0.113.50
      for (let i = 0; i < 5; i += 1) {
        const res = await fetch(`${running.baseUrl}/api/auth/unlock`, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'x-forwarded-for': '203.0.113.50, 10.0.0.1',
          },
          body: JSON.stringify({ pin: 'wrong' }),
        });
        expect(res.status).toBe(401);
      }

      // Same proxied client -> 429
      const blocked = await fetch(`${running.baseUrl}/api/auth/unlock`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-forwarded-for': '203.0.113.50, 10.0.0.2',
        },
        body: JSON.stringify({ pin: '246810' }),
      });
      expect(blocked.status).toBe(429);

      // Different proxied client via X-Real-IP -> 200
      const otherClient = await fetch(`${running.baseUrl}/api/auth/unlock`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-real-ip': '203.0.113.77',
        },
        body: JSON.stringify({ pin: '246810' }),
      });
      expect(otherClient.status).toBe(200);

      expect(running.resolvedIps.slice(0, 6)).toEqual(Array(6).fill('203.0.113.50'));
      expect(running.resolvedIps[6]).toBe('203.0.113.77');
    });

    it('reads only CF-Connecting-IP on Cloudflare Workers resolver (ignores X-Forwarded-For and X-Real-IP)', async () => {
      const { app, db } = await createInMemoryApp({
        trustProxy: true,
        clientIpResolver: cloudflareClientIpResolver,
      });
      cleanupTasks.push(() => db.close());

      for (let i = 0; i < 5; i += 1) {
        const res = await app.request('https://club.example.com/api/auth/unlock', {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'cf-connecting-ip': '198.51.100.42',
            'x-forwarded-for': `203.0.113.${i}`,
            'x-real-ip': `192.0.2.${i}`,
          },
          body: JSON.stringify({ pin: 'wrong' }),
        });
        expect(res.status).toBe(401);
      }

      // Spoofing X-Forwarded-For does not bypass CF-Connecting-IP lockout
      const blocked = await app.request('https://club.example.com/api/auth/unlock', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'cf-connecting-ip': '198.51.100.42',
          'x-forwarded-for': '203.0.113.250',
        },
        body: JSON.stringify({ pin: '246810' }),
      });
      expect(blocked.status).toBe(429);

      // Pure unit sanity check on extractClientIp modes
      const hdrs = new Headers({
        'cf-connecting-ip': '1.1.1.1',
        'x-forwarded-for': '2.2.2.2, 3.3.3.3',
        'x-real-ip': '4.4.4.4',
      });
      expect(extractClientIp(hdrs, { trustMode: 'none', fallbackIp: '127.0.0.1' })).toBe(
        '127.0.0.1',
      );
      expect(extractClientIp(hdrs, { trustMode: 'proxy', fallbackIp: '127.0.0.1' })).toBe(
        '2.2.2.2',
      );
      expect(extractClientIp(hdrs, { trustMode: 'cloudflare', fallbackIp: '127.0.0.1' })).toBe(
        '1.1.1.1',
      );
    });
  });

  describe('SEC-02: JSON body size caps (4 KB on /api/auth/unlock, 256 KB on other JSON writes)', () => {
    it('rejects POST /api/auth/unlock > 4 KB with 413 PAYLOAD_TOO_LARGE (both Content-Length and chunked stream)', async () => {
      const { app, db } = await createInMemoryApp();
      cleanupTasks.push(() => db.close());

      const oversizedPayload = JSON.stringify({ pin: '246810', pad: 'x'.repeat(4096) });
      expect(Buffer.byteLength(oversizedPayload)).toBeGreaterThan(4096);

      // With Content-Length
      const withLen = await app.request('http://localhost/api/auth/unlock', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'content-length': String(Buffer.byteLength(oversizedPayload)),
        },
        body: oversizedPayload,
      });
      expect(withLen.status).toBe(413);
      expect((await withLen.json()).error.code).toBe('PAYLOAD_TOO_LARGE');
      expect(withLen.headers.get('cache-control')).toBe('no-store');

      // Chunked stream with NO Content-Length (duplex: 'half')
      const streamTracker = makeCountingStream({ totalBytes: 64 * 1024, chunkBytes: 1024 });
      const chunkedReq = new Request('http://localhost/api/auth/unlock', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: streamTracker.stream,
        duplex: 'half',
      } as RequestInit);
      const chunkedRes = await app.request(chunkedReq);
      expect(chunkedRes.status).toBe(413);
      expect((await chunkedRes.json()).error.code).toBe('PAYLOAD_TOO_LARGE');
      expect(streamTracker.wasCancelled()).toBe(true);
      expect(streamTracker.getBytesProduced()).toBeLessThan(16 * 1024);
    });

    it('rejects > 256 KB bodies on other JSON write routes (as host) with 413 PAYLOAD_TOO_LARGE', async () => {
      const { app, db } = await createInMemoryApp();
      cleanupTasks.push(() => db.close());

      const cookie = await unlockCookie(app);
      const largeBody = JSON.stringify({ name: 'Big Club', extra: 'a'.repeat(256 * 1024) });
      expect(Buffer.byteLength(largeBody)).toBeGreaterThan(256 * 1024);

      // With Content-Length
      const resWithLen = await app.request('http://localhost/api/clubs', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'content-length': String(Buffer.byteLength(largeBody)),
          cookie,
        },
        body: largeBody,
      });
      expect(resWithLen.status).toBe(413);
      expect((await resWithLen.json()).error.code).toBe('PAYLOAD_TOO_LARGE');

      // Chunked stream with NO Content-Length
      const streamTracker = makeCountingStream({ totalBytes: 2 * 1024 * 1024, chunkBytes: 32 * 1024 });
      const chunkedReq = new Request('http://localhost/api/clubs', {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie },
        body: streamTracker.stream,
        duplex: 'half',
      } as RequestInit);
      const resChunked = await app.request(chunkedReq);
      expect(resChunked.status).toBe(413);
      expect((await resChunked.json()).error.code).toBe('PAYLOAD_TOO_LARGE');
      expect(streamTracker.wasCancelled()).toBe(true);
      expect(streamTracker.getBytesProduced()).toBeLessThan(512 * 1024);
    });
  });

  describe('SEC-03: Streaming 5 MB cap with early abort on POST /api/backup/import', () => {
    it('rejects > 5 MB with Content-Length and aborts chunked stream early without buffering full stream', async () => {
      const { app, db } = await createInMemoryApp();
      cleanupTasks.push(() => db.close());

      const cookie = await unlockCookie(app);

      // 1) Fast reject via Content-Length > 5 MB
      const clTracker = makeCountingStream({
        totalBytes: MAX_BACKUP_BYTES + 1024 * 1024,
        chunkBytes: 64 * 1024,
      });
      const clReq = new Request('http://localhost/api/backup/import', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'content-length': String(MAX_BACKUP_BYTES + 1024 * 1024),
          cookie,
        },
        body: clTracker.stream,
        duplex: 'half',
      } as RequestInit);
      const clRes = await app.request(clReq);
      expect(clRes.status).toBe(413);
      expect((await clRes.json()).error.code).toBe('PAYLOAD_TOO_LARGE');
      expect(clTracker.wasCancelled()).toBe(true);
      expect(clTracker.getBytesProduced()).toBeLessThanOrEqual(64 * 1024);

      // 2) Chunked stream (no Content-Length) sized at 20 MB must abort right after crossing 5 MB
      const twentyMb = 20 * 1024 * 1024;
      const chunkedTracker = makeCountingStream({
        totalBytes: twentyMb,
        chunkBytes: 64 * 1024,
      });
      const chunkedReq = new Request('http://localhost/api/backup/import', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          cookie,
        },
        body: chunkedTracker.stream,
        duplex: 'half',
      } as RequestInit);
      const chunkedRes = await app.request(chunkedReq);
      expect(chunkedRes.status).toBe(413);
      expect((await chunkedRes.json()).error.code).toBe('PAYLOAD_TOO_LARGE');
      expect(chunkedTracker.wasCancelled()).toBe(true);
      // Stopped well before consuming the 20 MB stream (right past 5 MB)
      expect(chunkedTracker.getBytesProduced()).toBeGreaterThan(MAX_BACKUP_BYTES);
      expect(chunkedTracker.getBytesProduced()).toBeLessThan(6 * 1024 * 1024);
    });
  });

  describe('SEC-05 & SEC-06: Security headers, Cache-Control: no-store, HSTS, and X-Forwarded-Proto trust', () => {
    it('sets Cache-Control: no-store on /api/auth/*, Permissions-Policy on all responses, and gates HSTS & Secure cookie behind HTTPS / TRUST_PROXY', async () => {
      // Untrusted proxy (default TRUST_PROXY=false)
      const { app: untrustedApp, db: db1 } = await createInMemoryApp({ trustProxy: false });
      cleanupTasks.push(() => db1.close());

      // /api/auth/status over HTTP with spoofed X-Forwarded-Proto: https -> no HSTS
      const statusHttp = await untrustedApp.request('http://localhost:3000/api/auth/status', {
        headers: { 'x-forwarded-proto': 'https' },
      });
      expect(statusHttp.status).toBe(200);
      expect(statusHttp.headers.get('cache-control')).toBe('no-store');
      expect(statusHttp.headers.get('permissions-policy')).toContain('camera=()');
      expect(statusHttp.headers.get('permissions-policy')).toContain('microphone=()');
      expect(statusHttp.headers.get('permissions-policy')).toContain('geolocation=()');
      expect(statusHttp.headers.get('strict-transport-security')).toBeNull();

      // Unlock over HTTP with spoofed X-Forwarded-Proto: https when TRUST_PROXY=false -> NO Secure cookie, NO HSTS
      const unlockSpoofHttps = await untrustedApp.request('http://localhost:3000/api/auth/unlock', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-forwarded-proto': 'https',
        },
        body: JSON.stringify({ pin: '246810' }),
      });
      expect(unlockSpoofHttps.status).toBe(200);
      expect(unlockSpoofHttps.headers.get('cache-control')).toBe('no-store');
      expect(unlockSpoofHttps.headers.get('set-cookie')).not.toContain('Secure');
      expect(unlockSpoofHttps.headers.get('strict-transport-security')).toBeNull();

      // Unlock over real HTTPS with spoofed X-Forwarded-Proto: http when TRUST_PROXY=false -> STILL gets Secure cookie & HSTS
      const unlockRealHttps = await untrustedApp.request('https://mabar.example.com/api/auth/unlock', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-forwarded-proto': 'http',
        },
        body: JSON.stringify({ pin: '246810' }),
      });
      expect(unlockRealHttps.status).toBe(200);
      expect(unlockRealHttps.headers.get('cache-control')).toBe('no-store');
      expect(unlockRealHttps.headers.get('set-cookie')).toContain('Secure');
      expect(unlockRealHttps.headers.get('strict-transport-security')).toBe(
        'max-age=31536000; includeSubDomains',
      );

      // Lock also has Cache-Control: no-store
      const lockRes = await untrustedApp.request('https://mabar.example.com/api/auth/lock', {
        method: 'POST',
      });
      expect(lockRes.status).toBe(200);
      expect(lockRes.headers.get('cache-control')).toBe('no-store');
      expect(lockRes.headers.get('set-cookie')).toContain('Secure');
      expect(lockRes.headers.get('strict-transport-security')).toBe(
        'max-age=31536000; includeSubDomains',
      );

      // Trusted proxy (TRUST_PROXY=true): honors X-Forwarded-Proto: https for both HSTS and Secure cookie
      const { app: trustedApp, db: db2 } = await createInMemoryApp({ trustProxy: true });
      cleanupTasks.push(() => db2.close());

      const proxiedUnlock = await trustedApp.request('http://127.0.0.1:3000/api/auth/unlock', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-forwarded-proto': 'https',
        },
        body: JSON.stringify({ pin: '246810' }),
      });
      expect(proxiedUnlock.status).toBe(200);
      expect(proxiedUnlock.headers.get('set-cookie')).toContain('Secure');
      expect(proxiedUnlock.headers.get('strict-transport-security')).toBe(
        'max-age=31536000; includeSubDomains',
      );

      const proxiedHttpHealth = await trustedApp.request('http://127.0.0.1:3000/api/health', {
        headers: { 'x-forwarded-proto': 'http' },
      });
      expect(proxiedHttpHealth.status).toBe(200);
      expect(proxiedHttpHealth.headers.get('permissions-policy')).toContain('camera=()');
      expect(proxiedHttpHealth.headers.get('strict-transport-security')).toBeNull();
    });
  });

  describe('Reviewer polish: Late joiner in full_schedule mode excludes unstarted pending rounds', () => {
    it('computes joinRound and joinPlayOffset from non-pending rounds only and schedules late joiner on regenerated pending rounds', async () => {
      const { app, db } = await createInMemoryApp();
      cleanupTasks.push(() => db.close());

      const cookie = await unlockCookie(app);
      const authHeaders = { 'content-type': 'application/json', cookie };

      // Create full_schedule doubles session with 4 players and 4 pre-generated pending rounds
      const createRes = await app.request('http://localhost/api/sessions', {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({
          title: 'Full Schedule Late Joiner Test',
          format: 'doubles',
          genderRule: 'any',
          scheduleMode: 'full_schedule',
          courtCount: 1,
          totalRounds: 4,
          players: [
            { displayName: 'Adi', gender: 'M', skillLevel: 3 },
            { displayName: 'Budi', gender: 'M', skillLevel: 3 },
            { displayName: 'Citra', gender: 'F', skillLevel: 3 },
            { displayName: 'Dewi', gender: 'F', skillLevel: 3 },
          ],
        }),
      });
      expect(createRes.status).toBe(201);
      const snap = await createRes.json();
      const sessionId: string = snap.session.id;
      expect(snap.rounds).toHaveLength(4);
      expect(snap.rounds.every((r: { status: string }) => r.status === 'pending')).toBe(true);

      // Complete Round 1 (status -> 'completed') and Start Round 2 (status -> 'in_progress')
      // Rounds 3 & 4 remain 'pending'
      const r1MatchId: string = snap.rounds[0].matches[0].id;
      const scoreR1 = await app.request(`http://localhost/api/matches/${r1MatchId}/score`, {
        method: 'PATCH',
        headers: authHeaders,
        body: JSON.stringify({ teamAScore: 21, teamBScore: 15 }),
      });
      expect(scoreR1.status).toBe(200);

      const r2Id: string = snap.rounds[1].id;
      const startR2 = await app.request(
        `http://localhost/api/sessions/${sessionId}/rounds/${r2Id}/start`,
        { method: 'POST', headers: authHeaders },
      );
      expect(startR2.status).toBe(200);
      expect((await startR2.json()).round.status).toBe('in_progress');

      // Add a late joiner while Rounds 3 & 4 are still pending
      const lateRes = await app.request(`http://localhost/api/sessions/${sessionId}/players`, {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({ displayName: 'Eko (Late)', gender: 'M', skillLevel: 3 }),
      });
      expect(lateRes.status).toBe(201);
      const { player: latePlayer } = await lateRes.json();

      // joinRound must be 3 (max non-pending round 2 + 1), NOT 5 (which would wrongly count pending rounds 3 & 4)
      expect(latePlayer.joinRound).toBe(3);
      // joinPlayOffset must be 2 (each of the 4 active players played in Rounds 1 & 2), NOT 4
      expect(latePlayer.joinPlayOffset).toBe(2);

      // Regenerate pending rounds (Rounds 3 & 4) -> late joiner should play immediately in Round 3!
      const regenRes = await app.request(
        `http://localhost/api/sessions/${sessionId}/rounds/generate`,
        { method: 'POST', headers: authHeaders },
      );
      expect(regenRes.status).toBe(201);
      const regen = await regenRes.json();
      expect(regen.rounds).toHaveLength(2);
      expect(regen.rounds[0].roundNumber).toBe(3);
      expect(regen.rounds[1].roundNumber).toBe(4);

      const round3OnCourt = regen.rounds[0].matches.flatMap(
        (m: { teamA: string[]; teamB: string[] }) => [...m.teamA, ...m.teamB],
      );
      expect(round3OnCourt).toContain(latePlayer.id);
    });
  });
});
