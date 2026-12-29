import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createApp, type ClientIpResolver } from '../src/server/app.js';
import { SlidingWindowRateLimiter } from '../src/server/auth/rate-limit.js';
import { resolveMigrationsDir, runMigrations } from '../src/server/db/migrate.js';
import { BetterSqliteAdapter } from '../src/server/db/sqlite-adapter.js';
import {
  appendRally,
  createInitialBadmintonLiveDetail,
} from '../src/shared/scoring/badminton-live.js';
import type {
  BackupEnvelopeV1,
  BadmintonLiveScoreDetail,
  CourtScoreboardResponse,
  FinishLiveMatchResponse,
  LiveScoreUpdateResponse,
  SessionSnapshotDto,
  SetUmpirePinResponse,
  UmpireUnlockResponse,
} from '../src/shared/types.js';

type TestApp = ReturnType<typeof createApp>;

const HOST_PIN = '246810';

async function setupTestApp(opts?: {
  hostPin?: string;
  sessionSecret?: string;
  now?: () => number;
  trustProxy?: boolean;
  clientIpResolver?: ClientIpResolver;
}) {
  const db = new BetterSqliteAdapter(':memory:');
  await runMigrations(db);
  let tick = 1_766_000_000_000;
  const nowFn =
    opts?.now ??
    (() => {
      tick += 1000;
      return tick;
    });
  const rateLimiter = new SlidingWindowRateLimiter();
  const app = createApp({
    db,
    hostPin: opts && 'hostPin' in opts ? opts.hostPin : HOST_PIN,
    sessionSecret: opts?.sessionSecret ?? 'umpire-scoreboard-test-secret',
    rateLimiter,
    now: nowFn,
    trustProxy: opts?.trustProxy,
    clientIpResolver: opts?.clientIpResolver,
  });

  const unlockRes = await app.request('http://localhost/api/auth/unlock', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ pin: HOST_PIN }),
  });
  expect(unlockRes.status).toBe(200);
  const hostCookie = (unlockRes.headers.get('set-cookie') ?? '').split(';')[0] ?? '';

  return { app, db, rateLimiter, hostCookie };
}

async function api(
  app: TestApp,
  method: string,
  urlPath: string,
  opts?: {
    cookie?: string;
    body?: unknown;
    headers?: Record<string, string>;
    origin?: string;
  },
): Promise<Response> {
  const headers: Record<string, string> = { ...(opts?.headers ?? {}) };
  if (opts?.cookie) headers.cookie = opts.cookie;
  if (opts?.body !== undefined) headers['content-type'] = 'application/json';
  const url = opts?.origin ? `${opts.origin}${urlPath}` : `http://localhost${urlPath}`;
  return app.request(url, {
    method,
    headers,
    body:
      opts?.body === undefined
        ? undefined
        : typeof opts.body === 'string'
          ? opts.body
          : JSON.stringify(opts.body),
  });
}

function makePlayers(count: number, prefix = 'Player') {
  return Array.from({ length: count }, (_, i) => ({
    displayName: `${prefix} ${i + 1}`,
    gender: i % 2 === 0 ? 'M' : 'F',
    skillLevel: (i % 5) + 1,
  }));
}

async function createBadmintonSession(
  app: TestApp,
  hostCookie: string,
  overrides?: Record<string, unknown>,
): Promise<SessionSnapshotDto> {
  const res = await api(app, 'POST', '/api/sessions', {
    cookie: hostCookie,
    body: {
      title: 'Friday Badminton Night',
      sport: 'badminton',
      format: 'doubles',
      genderRule: 'any',
      scheduleMode: 'round_by_round',
      courtCount: 2,
      targetScore: 21,
      players: makePlayers(8),
      generateFirstRound: true,
      ...overrides,
    },
  });
  expect(res.status).toBe(201);
  return (await res.json()) as SessionSnapshotDto;
}

async function unlockUmpire(
  app: TestApp,
  sessionId: string,
  pin: string,
  courtNumber: number,
  opts?: { origin?: string; headers?: Record<string, string> },
): Promise<{ res: Response; cookie: string; setCookie: string }> {
  const res = await api(app, 'POST', `/api/sessions/${sessionId}/umpire/unlock`, {
    body: { pin, courtNumber },
    origin: opts?.origin,
    headers: opts?.headers,
  });
  const setCookie = res.headers.get('set-cookie') ?? '';
  const cookie = setCookie.split(';')[0] ?? '';
  return { res, cookie, setCookie };
}

function makeLiveDetail(
  teamA: readonly string[],
  teamB: readonly string[],
  rallies: ReadonlyArray<'A' | 'B'> = [],
): BadmintonLiveScoreDetail {
  let detail = createInitialBadmintonLiveDetail({
    teamA,
    teamB,
    initialServerTeam: 'A',
    startedAtMs: rallies.length > 0 ? 1_766_000_000_000 : null,
  });
  for (const w of rallies) {
    detail = appendRally(detail, w);
  }
  return detail;
}

describe('Umpire PIN Auth, BWF Live Scoring & Court Scoreboard APIs (ZAY-79)', () => {
  const openDbs: BetterSqliteAdapter[] = [];

  afterEach(() => {
    for (const db of openDbs.splice(0)) {
      db.close();
    }
  });

  it('applies migration 0005 cleanly on SQLite with additive defaults and leaves existing rows untouched', async () => {
    const db = new BetterSqliteAdapter(':memory:');
    openDbs.push(db);

    const migrationsDir = resolveMigrationsDir();
    const files = fs
      .readdirSync(migrationsDir)
      .filter((f) => f.endsWith('.sql'))
      .sort((a, b) => a.localeCompare(b));

    expect(files).toContain('0005_umpire_scoreboard.sql');

    // Apply migrations 0001..0004 only
    await db.execute(
      `CREATE TABLE IF NOT EXISTS _migrations (
        name TEXT PRIMARY KEY,
        applied_at TEXT NOT NULL
      )`,
    );
    for (const file of files.filter((f) => f < '0005_umpire_scoreboard.sql')) {
      const sql = fs.readFileSync(path.join(migrationsDir, file), 'utf8');
      db.execMigrationSql(sql);
      await db.execute('INSERT INTO _migrations (name, applied_at) VALUES (?, ?)', [
        file,
        '2026-01-01T00:00:00.000Z',
      ]);
    }

    // Seed an existing session row before migration 0005
    await db.execute(
      `INSERT INTO sessions (
        id, club_id, title, sport, status, format, gender_rule, schedule_mode,
        is_mexicano, scoring_mode, scoring_config_json,
        court_count, target_score, total_rounds,
        skill_balancing, avoid_repeats, fair_bench_rotation, per_court_queue,
        payment_accounts_customized, started_at, ended_at, created_at, updated_at
      ) VALUES (?, NULL, ?, 'badminton', 'active', 'doubles', 'any', 'round_by_round',
        0, 'badminton_rally', '{}', 2, 21, NULL, 1, 1, 1, 0, 0, ?, NULL, ?, ?)`,
      [
        'pre-0005-session',
        'Legacy Active Session',
        '2026-01-01T10:00:00.000Z',
        '2026-01-01T10:00:00.000Z',
        '2026-01-01T10:00:00.000Z',
      ],
    );

    // Now run runMigrations to apply 0005_umpire_scoreboard.sql
    const newlyApplied = await runMigrations(db, migrationsDir);
    expect(newlyApplied).toEqual(['0005_umpire_scoreboard.sql']);

    // Verify new columns exist on sessions
    const columns = await db.query<{ name: string; notnull: number; dflt_value: string | null }>(
      'PRAGMA table_info(sessions)',
    );
    const colMap = new Map(columns.map((c) => [c.name, c]));
    expect(colMap.has('umpire_pin_hash')).toBe(true);
    expect(colMap.has('umpire_pin_salt')).toBe(true);
    expect(colMap.has('umpire_pin_version')).toBe(true);
    expect(colMap.get('umpire_pin_version')?.notnull).toBe(1);
    expect(colMap.get('umpire_pin_version')?.dflt_value).toBe('0');

    // Verify existing row untouched with expected defaults
    const existingRow = await db.queryOne<{
      id: string;
      title: string;
      status: string;
      sport: string;
      umpire_pin_hash: string | null;
      umpire_pin_salt: string | null;
      umpire_pin_version: number;
    }>(
      `SELECT id, title, status, sport, umpire_pin_hash, umpire_pin_salt, umpire_pin_version
       FROM sessions WHERE id = ?`,
      ['pre-0005-session'],
    );
    expect(existingRow).toEqual({
      id: 'pre-0005-session',
      title: 'Legacy Active Session',
      status: 'active',
      sport: 'badminton',
      umpire_pin_hash: null,
      umpire_pin_salt: null,
      umpire_pin_version: 0,
    });
  });

  it('allows Host to enable (auto & custom 4-6 digit), rotate, and disable Umpire PIN; rejects non-Host with 401', async () => {
    const { app, db, hostCookie } = await setupTestApp();
    openDbs.push(db);

    const snap = await createBadmintonSession(app, hostCookie);
    const sessionId = snap.session.id;

    // Unauthenticated rejected with 401
    const unauthRes = await api(app, 'POST', `/api/sessions/${sessionId}/umpire-pin`, {
      body: { enabled: true },
    });
    expect(unauthRes.status).toBe(401);
    expect(unauthRes.headers.get('cache-control')).toBe('no-store');

    // Host enables with auto-generated 4-digit PIN
    const autoRes = await api(app, 'POST', `/api/sessions/${sessionId}/umpire-pin`, {
      cookie: hostCookie,
      body: { enabled: true },
    });
    expect(autoRes.status).toBe(200);
    expect(autoRes.headers.get('cache-control')).toBe('no-store');
    const autoBody = (await autoRes.json()) as SetUmpirePinResponse;
    expect(autoBody.enabled).toBe(true);
    expect(autoBody.pin).toMatch(/^\d{4}$/);
    expect(autoBody.pinVersion).toBe(1);

    // Host rotates to custom 6-digit PIN
    const customRes = await api(app, 'POST', `/api/sessions/${sessionId}/umpire-pin`, {
      cookie: hostCookie,
      body: { enabled: true, pin: '583920' },
    });
    expect(customRes.status).toBe(200);
    const customBody = (await customRes.json()) as SetUmpirePinResponse;
    expect(customBody).toEqual({ enabled: true, pin: '583920', pinVersion: 2 });

    // Invalid PIN formats rejected with 400
    for (const badPin of ['123', '1234567', '12ab', '']) {
      const badRes = await api(app, 'POST', `/api/sessions/${sessionId}/umpire-pin`, {
        cookie: hostCookie,
        body: { enabled: true, pin: badPin },
      });
      expect(badRes.status).toBe(400);
    }

    // Umpire cannot call /umpire-pin -> 401
    const { cookie: umpireCookie } = await unlockUmpire(app, sessionId, '583920', 1);
    const umpireManageRes = await api(app, 'POST', `/api/sessions/${sessionId}/umpire-pin`, {
      cookie: umpireCookie,
      body: { enabled: true, pin: '9999' },
    });
    expect(umpireManageRes.status).toBe(401);

    // Host disables PIN
    const disableRes = await api(app, 'POST', `/api/sessions/${sessionId}/umpire-pin`, {
      cookie: hostCookie,
      body: { enabled: false },
    });
    expect(disableRes.status).toBe(200);
    const disableBody = (await disableRes.json()) as SetUmpirePinResponse;
    expect(disableBody).toEqual({ enabled: false, pinVersion: 3 });

    const dbRow = await db.queryOne<{
      umpire_pin_hash: string | null;
      umpire_pin_salt: string | null;
      umpire_pin_version: number;
    }>(
      'SELECT umpire_pin_hash, umpire_pin_salt, umpire_pin_version FROM sessions WHERE id = ?',
      [sessionId],
    );
    expect(dbRow).toEqual({
      umpire_pin_hash: null,
      umpire_pin_salt: null,
      umpire_pin_version: 3,
    });
  });

  it('sets HttpOnly, SameSite=Lax, Cache-Control: no-store on umpire unlock and enforces 5-failure 429 rate limiting', async () => {
    const { app, db, hostCookie } = await setupTestApp({
      clientIpResolver: (c) => c.req.header('x-test-ip') ?? '10.0.0.1',
    });
    openDbs.push(db);

    const snap = await createBadmintonSession(app, hostCookie);
    const sessionId = snap.session.id;

    await api(app, 'POST', `/api/sessions/${sessionId}/umpire-pin`, {
      cookie: hostCookie,
      body: { enabled: true, pin: '4321' },
    });

    // Happy path over HTTP
    const { res: okRes, setCookie, cookie } = await unlockUmpire(app, sessionId, '4321', 1, {
      headers: { 'x-test-ip': '192.168.1.10' },
    });
    expect(okRes.status).toBe(200);
    expect(okRes.headers.get('cache-control')).toBe('no-store');
    expect(setCookie).toContain('brm_umpire=');
    expect(setCookie).toContain('HttpOnly');
    expect(setCookie).toContain('SameSite=Lax');
    expect(setCookie).toContain('Path=/');
    expect(cookie.startsWith('brm_umpire=')).toBe(true);
    const okBody = (await okRes.json()) as UmpireUnlockResponse;
    expect(okBody).toEqual({
      isUmpire: true,
      sessionId,
      courtNumber: 1,
      pinVersion: 1,
    });

    // HTTPS sets Secure flag
    const { res: httpsRes, setCookie: httpsSetCookie } = await unlockUmpire(
      app,
      sessionId,
      '4321',
      2,
      {
        origin: 'https://court.example.com',
        headers: { 'x-test-ip': '192.168.1.11' },
      },
    );
    expect(httpsRes.status).toBe(200);
    expect(httpsSetCookie).toContain('Secure');
    expect(httpsSetCookie).toContain('HttpOnly');
    expect(httpsSetCookie).toContain('SameSite=Lax');

    // Lock clears brm_umpire cookie with no-store
    const lockRes = await api(app, 'POST', `/api/sessions/${sessionId}/umpire/lock`, {
      cookie,
    });
    expect(lockRes.status).toBe(200);
    expect(lockRes.headers.get('cache-control')).toBe('no-store');
    expect(lockRes.headers.get('set-cookie')).toContain('brm_umpire=');
    expect(lockRes.headers.get('set-cookie')).toContain('Max-Age=0');

    // Wrong PIN -> 401 x 5, then 6th -> 429 RATE_LIMITED with Retry-After
    const attackerHeaders = { 'x-test-ip': '203.0.113.55' };
    for (let i = 0; i < 5; i += 1) {
      const failRes = await api(app, 'POST', `/api/sessions/${sessionId}/umpire/unlock`, {
        body: { pin: '0000', courtNumber: 1 },
        headers: attackerHeaders,
      });
      expect(failRes.status).toBe(401);
      expect(failRes.headers.get('cache-control')).toBe('no-store');
      expect((await failRes.json()).error.code).toBe('INVALID_PIN');
    }

    // 6th attempt blocked with 429 even if PIN is now correct
    const blockedRes = await api(app, 'POST', `/api/sessions/${sessionId}/umpire/unlock`, {
      body: { pin: '4321', courtNumber: 1 },
      headers: attackerHeaders,
    });
    expect(blockedRes.status).toBe(429);
    expect(blockedRes.headers.get('cache-control')).toBe('no-store');
    const retryAfter = Number(blockedRes.headers.get('retry-after'));
    expect(Number.isInteger(retryAfter)).toBe(true);
    expect(retryAfter).toBeGreaterThan(0);
    expect((await blockedRes.json()).error.code).toBe('RATE_LIMITED');
  });

  it('enforces strict cookie isolation so brm_umpire cannot access any Host-only routes (401)', async () => {
    const { app, db, hostCookie } = await setupTestApp();
    openDbs.push(db);

    const snap = await createBadmintonSession(app, hostCookie);
    const sessionId = snap.session.id;
    const matchId = snap.rounds[0].matches[0].id;

    await api(app, 'POST', `/api/sessions/${sessionId}/umpire-pin`, {
      cookie: hostCookie,
      body: { enabled: true, pin: '7777' },
    });
    const { cookie: umpireCookie } = await unlockUmpire(app, sessionId, '7777', 1);

    // Auth status treats brm_umpire as NOT host
    const statusRes = await api(app, 'GET', '/api/auth/status', { cookie: umpireCookie });
    expect(statusRes.status).toBe(200);
    expect(await statusRes.json()).toEqual({ isHost: false, pinConfigured: true });

    // Host-only endpoints must all return 401 UNAUTHORIZED
    const hostOnlyChecks: Array<{ method: string; path: string; body?: unknown }> = [
      { method: 'GET', path: '/api/payment-accounts' },
      {
        method: 'POST',
        path: '/api/payment-accounts',
        body: {
          accountType: 'bank',
          providerName: 'BCA',
          accountNumber: '1234567890',
          accountHolder: 'Host',
        },
      },
      { method: 'GET', path: '/api/backup/export' },
      {
        method: 'POST',
        path: `/api/sessions/${sessionId}/umpire-pin`,
        body: { enabled: false },
      },
      {
        method: 'PATCH',
        path: `/api/sessions/${sessionId}`,
        body: { status: 'completed' },
      },
      {
        method: 'POST',
        path: `/api/sessions/${sessionId}/rounds/generate`,
      },
      {
        method: 'PATCH',
        path: `/api/matches/${matchId}/score`,
        body: { teamAScore: 21, teamBScore: 10 },
      },
    ];

    for (const check of hostOnlyChecks) {
      const res = await api(app, check.method, check.path, {
        cookie: umpireCookie,
        body: check.body,
      });
      expect(res.status, `${check.method} ${check.path}`).toBe(401);
      expect((await res.json()).error.code).toBe('UNAUTHORIZED');
    }
  });

  it('enforces cross-court and cross-session isolation (403 FORBIDDEN) while allowing Host override on any court', async () => {
    const { app, db, hostCookie } = await setupTestApp();
    openDbs.push(db);

    const session1 = await createBadmintonSession(app, hostCookie, { title: 'Session 1' });
    const session2 = await createBadmintonSession(app, hostCookie, { title: 'Session 2' });

    const s1Court1 = session1.rounds[0].matches.find((m) => m.courtNumber === 1)!;
    const s1Court2 = session1.rounds[0].matches.find((m) => m.courtNumber === 2)!;
    const s2Court1 = session2.rounds[0].matches.find((m) => m.courtNumber === 1)!;

    await api(app, 'POST', `/api/sessions/${session1.session.id}/umpire-pin`, {
      cookie: hostCookie,
      body: { enabled: true, pin: '1111' },
    });
    await api(app, 'POST', `/api/sessions/${session2.session.id}/umpire-pin`, {
      cookie: hostCookie,
      body: { enabled: true, pin: '2222' },
    });

    // Umpire unlocks for Session 1, Court 1
    const { cookie: umpireS1C1 } = await unlockUmpire(app, session1.session.id, '1111', 1);

    // Allowed on Session 1, Court 1
    const okPatch = await api(app, 'PATCH', `/api/matches/${s1Court1.id}/live-score`, {
      cookie: umpireS1C1,
      body: {
        detail: makeLiveDetail(s1Court1.teamA, s1Court1.teamB, ['A']),
        expectedRevision: 0,
      },
    });
    expect(okPatch.status).toBe(200);
    expect(okPatch.headers.get('cache-control')).toBe('no-store');

    // Cross-court on Session 1, Court 2 -> 403 FORBIDDEN (live-score and finish-live)
    const crossCourtLive = await api(app, 'PATCH', `/api/matches/${s1Court2.id}/live-score`, {
      cookie: umpireS1C1,
      body: {
        detail: makeLiveDetail(s1Court2.teamA, s1Court2.teamB, ['A']),
        expectedRevision: 0,
      },
    });
    expect(crossCourtLive.status).toBe(403);
    expect((await crossCourtLive.json()).error.code).toBe('FORBIDDEN');

    const crossCourtFinish = await api(app, 'POST', `/api/matches/${s1Court2.id}/finish-live`, {
      cookie: umpireS1C1,
      body: {
        detail: makeLiveDetail(s1Court2.teamA, s1Court2.teamB, ['A']),
      },
    });
    expect(crossCourtFinish.status).toBe(403);
    expect((await crossCourtFinish.json()).error.code).toBe('FORBIDDEN');

    // Cross-session on Session 2, Court 1 -> 403 FORBIDDEN (live-score and finish-live)
    const crossSessionLive = await api(app, 'PATCH', `/api/matches/${s2Court1.id}/live-score`, {
      cookie: umpireS1C1,
      body: {
        detail: makeLiveDetail(s2Court1.teamA, s2Court1.teamB, ['A']),
        expectedRevision: 0,
      },
    });
    expect(crossSessionLive.status).toBe(403);
    expect((await crossSessionLive.json()).error.code).toBe('FORBIDDEN');

    const crossSessionFinish = await api(app, 'POST', `/api/matches/${s2Court1.id}/finish-live`, {
      cookie: umpireS1C1,
      body: {
        detail: makeLiveDetail(s2Court1.teamA, s2Court1.teamB, ['A']),
      },
    });
    expect(crossSessionFinish.status).toBe(403);
    expect((await crossSessionFinish.json()).error.code).toBe('FORBIDDEN');

    // Host (brm_host) can score and finish ANY court on ANY session
    const hostPatchC1 = await api(app, 'PATCH', `/api/matches/${s1Court1.id}/live-score`, {
      cookie: hostCookie,
      body: {
        detail: makeLiveDetail(s1Court1.teamA, s1Court1.teamB, ['A', 'B']),
        expectedRevision: 1,
      },
    });
    expect(hostPatchC1.status).toBe(200);

    const hostPatchC2 = await api(app, 'PATCH', `/api/matches/${s1Court2.id}/live-score`, {
      cookie: hostCookie,
      body: {
        detail: makeLiveDetail(s1Court2.teamA, s1Court2.teamB, ['B', 'B']),
        expectedRevision: 0,
      },
    });
    expect(hostPatchC2.status).toBe(200);

    const hostFinishC2 = await api(app, 'POST', `/api/matches/${s1Court2.id}/finish-live`, {
      cookie: hostCookie,
      body: {
        detail: makeLiveDetail(s1Court2.teamA, s1Court2.teamB, ['B', 'B', 'A']),
      },
    });
    expect(hostFinishC2.status).toBe(200);
    const finishBody = (await hostFinishC2.json()) as FinishLiveMatchResponse;
    expect(finishBody.match.status).toBe('completed');
    expect(finishBody.match.teamAScore).toBe(1);
    expect(finishBody.match.teamBScore).toBe(2);
  });

  it('immediately invalidates existing brm_umpire cookie on PIN rotation, PIN disable, and End Session (401)', async () => {
    const { app, db, hostCookie } = await setupTestApp();
    openDbs.push(db);

    const snap = await createBadmintonSession(app, hostCookie);
    const sessionId = snap.session.id;
    const court1Match = snap.rounds[0].matches.find((m) => m.courtNumber === 1)!;

    // Enable PIN v1 and unlock umpire
    await api(app, 'POST', `/api/sessions/${sessionId}/umpire-pin`, {
      cookie: hostCookie,
      body: { enabled: true, pin: '1234' },
    });
    const { cookie: cookieV1 } = await unlockUmpire(app, sessionId, '1234', 1);

    // Sanity check: works before rotation
    const ok1 = await api(app, 'PATCH', `/api/matches/${court1Match.id}/live-score`, {
      cookie: cookieV1,
      body: { detail: makeLiveDetail(court1Match.teamA, court1Match.teamB, ['A']) },
    });
    expect(ok1.status).toBe(200);

    // 1. Rotate PIN -> v2 immediately invalidates cookieV1
    await api(app, 'POST', `/api/sessions/${sessionId}/umpire-pin`, {
      cookie: hostCookie,
      body: { enabled: true, pin: '5678' },
    });
    const staleAfterRotate = await api(app, 'PATCH', `/api/matches/${court1Match.id}/live-score`, {
      cookie: cookieV1,
      body: { detail: makeLiveDetail(court1Match.teamA, court1Match.teamB, ['A', 'A']) },
    });
    expect(staleAfterRotate.status).toBe(401);
    expect((await staleAfterRotate.json()).error.code).toBe('UNAUTHORIZED');

    const sbAfterRotate = await api(app, 'GET', `/api/sessions/${sessionId}/courts/1/scoreboard`, {
      cookie: cookieV1,
    });
    expect(((await sbAfterRotate.json()) as CourtScoreboardResponse).auth.isUmpireForCourt).toBe(
      false,
    );

    // 2. Unlock with v2, then disable PIN -> v3 immediately invalidates cookieV2
    const { cookie: cookieV2 } = await unlockUmpire(app, sessionId, '5678', 1);
    const ok2 = await api(app, 'PATCH', `/api/matches/${court1Match.id}/live-score`, {
      cookie: cookieV2,
      body: { detail: makeLiveDetail(court1Match.teamA, court1Match.teamB, ['A', 'B']) },
    });
    expect(ok2.status).toBe(200);

    await api(app, 'POST', `/api/sessions/${sessionId}/umpire-pin`, {
      cookie: hostCookie,
      body: { enabled: false },
    });
    const staleAfterDisable = await api(app, 'POST', `/api/matches/${court1Match.id}/finish-live`, {
      cookie: cookieV2,
      body: { detail: makeLiveDetail(court1Match.teamA, court1Match.teamB, ['A', 'B', 'A']) },
    });
    expect(staleAfterDisable.status).toBe(401);

    // 3. Re-enable PIN (v4), unlock umpire, then End Session (PATCH /api/sessions/:id { status: 'completed' })
    const reEnableRes = await api(app, 'POST', `/api/sessions/${sessionId}/umpire-pin`, {
      cookie: hostCookie,
      body: { enabled: true, pin: '9090' },
    });
    expect(((await reEnableRes.json()) as SetUmpirePinResponse).pinVersion).toBe(4);
    const { cookie: cookieV4 } = await unlockUmpire(app, sessionId, '9090', 1);

    const endRes = await api(app, 'PATCH', `/api/sessions/${sessionId}`, {
      cookie: hostCookie,
      body: { status: 'completed' },
    });
    expect(endRes.status).toBe(200);

    // Verify End Session cleared umpire_pin_hash/salt and incremented umpire_pin_version to 5
    const rowAfterEnd = await db.queryOne<{
      status: string;
      umpire_pin_hash: string | null;
      umpire_pin_salt: string | null;
      umpire_pin_version: number;
    }>(
      'SELECT status, umpire_pin_hash, umpire_pin_salt, umpire_pin_version FROM sessions WHERE id = ?',
      [sessionId],
    );
    expect(rowAfterEnd).toEqual({
      status: 'completed',
      umpire_pin_hash: null,
      umpire_pin_salt: null,
      umpire_pin_version: 5,
    });

    // Existing cookieV4 immediately rejected with 401
    const staleAfterEnd = await api(app, 'PATCH', `/api/matches/${court1Match.id}/live-score`, {
      cookie: cookieV4,
      body: { detail: makeLiveDetail(court1Match.teamA, court1Match.teamB, ['A']) },
    });
    expect(staleAfterEnd.status).toBe(401);
    expect((await staleAfterEnd.json()).error.code).toBe('UNAUTHORIZED');
  });

  it('enforces optimistic concurrency with 409 REVISION_CONFLICT returning current server state', async () => {
    const { app, db, hostCookie } = await setupTestApp();
    openDbs.push(db);

    const snap = await createBadmintonSession(app, hostCookie);
    const sessionId = snap.session.id;
    const match = snap.rounds[0].matches.find((m) => m.courtNumber === 1)!;

    await api(app, 'POST', `/api/sessions/${sessionId}/umpire-pin`, {
      cookie: hostCookie,
      body: { enabled: true, pin: '2468' },
    });
    const { cookie: umpireCookie } = await unlockUmpire(app, sessionId, '2468', 1);

    // Revision 0 -> 1 succeeds
    const r1 = await api(app, 'PATCH', `/api/matches/${match.id}/live-score`, {
      cookie: umpireCookie,
      body: {
        detail: makeLiveDetail(match.teamA, match.teamB, ['A', 'A']),
        expectedRevision: 0,
      },
    });
    expect(r1.status).toBe(200);
    const r1Body = (await r1.json()) as LiveScoreUpdateResponse;
    expect(r1Body.match.scoreDetail?.revision).toBe(1);
    expect(r1Body.liveState.scoreA).toBe(2);
    expect(r1Body.liveState.scoreB).toBe(0);

    // Stale expectedRevision: 0 -> 409 REVISION_CONFLICT with current server state
    const conflictRes = await api(app, 'PATCH', `/api/matches/${match.id}/live-score`, {
      cookie: umpireCookie,
      body: {
        detail: makeLiveDetail(match.teamA, match.teamB, ['B']),
        expectedRevision: 0,
      },
    });
    expect(conflictRes.status).toBe(409);
    const conflictBody = (await conflictRes.json()) as {
      error: {
        code: string;
        details: {
          currentRevision: number;
          expectedRevision: number;
          match: { teamAScore: number; teamBScore: number; scoreDetail: { revision: number } };
          liveState: { scoreA: number; scoreB: number };
        };
      };
    };
    expect(conflictBody.error.code).toBe('REVISION_CONFLICT');
    expect(conflictBody.error.details.currentRevision).toBe(1);
    expect(conflictBody.error.details.expectedRevision).toBe(0);
    expect(conflictBody.error.details.match.teamAScore).toBe(2);
    expect(conflictBody.error.details.match.teamBScore).toBe(0);
    expect(conflictBody.error.details.match.scoreDetail.revision).toBe(1);
    expect(conflictBody.error.details.liveState.scoreA).toBe(2);
    expect(conflictBody.error.details.liveState.scoreB).toBe(0);

    // Fresh expectedRevision: 1 -> 2 succeeds
    const r2 = await api(app, 'PATCH', `/api/matches/${match.id}/live-score`, {
      cookie: umpireCookie,
      body: {
        detail: makeLiveDetail(match.teamA, match.teamB, ['A', 'A', 'B']),
        expectedRevision: 1,
      },
    });
    expect(r2.status).toBe(200);
    const r2Body = (await r2.json()) as LiveScoreUpdateResponse;
    expect(r2Body.match.scoreDetail?.revision).toBe(2);
    expect(r2Body.liveState.scoreA).toBe(2);
    expect(r2Body.liveState.scoreB).toBe(1);
  });

  it('serves public court scoreboard with weak ETag, 304 Not Modified, and ZERO secret/payment leakage', async () => {
    const { app, db, hostCookie } = await setupTestApp();
    openDbs.push(db);

    // Create a sensitive payment account
    const paRes = await api(app, 'POST', '/api/payment-accounts', {
      cookie: hostCookie,
      body: {
        accountType: 'bank',
        providerName: 'SecretBankXYZ',
        accountNumber: '998877665544',
        accountHolder: 'Secret Treasurer',
        isDefault: true,
      },
    });
    expect(paRes.status).toBe(201);

    const snap = await createBadmintonSession(app, hostCookie);
    const sessionId = snap.session.id;
    const match = snap.rounds[0].matches.find((m) => m.courtNumber === 1)!;

    // Enable umpire PIN
    await api(app, 'POST', `/api/sessions/${sessionId}/umpire-pin`, {
      cookie: hostCookie,
      body: { enabled: true, pin: '654321' },
    });

    const dbSecretRow = await db.queryOne<{
      umpire_pin_hash: string;
      umpire_pin_salt: string;
    }>('SELECT umpire_pin_hash, umpire_pin_salt FROM sessions WHERE id = ?', [sessionId]);
    expect(dbSecretRow?.umpire_pin_hash).toBeTruthy();
    expect(dbSecretRow?.umpire_pin_salt).toBeTruthy();

    // Public GET scoreboard (no cookie)
    const sb1 = await api(app, 'GET', `/api/sessions/${sessionId}/courts/1/scoreboard`);
    expect(sb1.status).toBe(200);
    const etag1 = sb1.headers.get('etag');
    expect(etag1).toMatch(/^W\/"[0-9a-f]{16}"$/);
    expect(sb1.headers.get('cache-control')).toBe('private, no-cache');
    expect(sb1.headers.get('vary')).toBe('Cookie');

    const rawText = await sb1.text();
    const sbData = JSON.parse(rawText) as CourtScoreboardResponse;
    expect(sbData.session.umpireEnabled).toBe(true);
    expect(sbData.auth).toEqual({ isHost: false, isUmpireForCourt: false });
    expect(sbData.courtNumber).toBe(1);
    expect(sbData.match?.id).toBe(match.id);
    expect(sbData.match?.liveState?.scoreA).toBe(0);
    expect(sbData.match?.liveState?.scoreB).toBe(0);

    // ZERO leakage check
    for (const forbidden of [
      'umpirePinHash',
      'umpirePinSalt',
      'umpirePinVersion',
      'umpire_pin_hash',
      'umpire_pin_salt',
      'umpire_pin_version',
      dbSecretRow!.umpire_pin_hash,
      dbSecretRow!.umpire_pin_salt,
      '654321',
      'SecretBankXYZ',
      '998877665544',
      'Secret Treasurer',
      'paymentAccounts',
    ]) {
      expect(rawText).not.toContain(forbidden);
    }

    // 304 Not Modified on matching If-None-Match
    const sb304 = await api(app, 'GET', `/api/sessions/${sessionId}/courts/1/scoreboard`, {
      headers: { 'if-none-match': etag1! },
    });
    expect(sb304.status).toBe(304);
    expect(await sb304.text()).toBe('');

    // After live score mutation, ETag changes and returns 200 with updated live state
    await api(app, 'PATCH', `/api/matches/${match.id}/live-score`, {
      cookie: hostCookie,
      body: { detail: makeLiveDetail(match.teamA, match.teamB, ['A', 'A', 'B']) },
    });

    const sb2 = await api(app, 'GET', `/api/sessions/${sessionId}/courts/1/scoreboard`, {
      headers: { 'if-none-match': etag1! },
    });
    expect(sb2.status).toBe(200);
    const etag2 = sb2.headers.get('etag');
    expect(etag2).not.toBe(etag1);
    const sb2Data = (await sb2.json()) as CourtScoreboardResponse;
    expect(sb2Data.match?.liveState?.scoreA).toBe(2);
    expect(sb2Data.match?.liveState?.scoreB).toBe(1);

    // Public GET /api/sessions/:id also leaks zero umpire PIN secrets
    const sessionGetText = await (
      await api(app, 'GET', `/api/sessions/${sessionId}`)
    ).text();
    expect(sessionGetText).not.toContain(dbSecretRow!.umpire_pin_hash);
    expect(sessionGetText).not.toContain(dbSecretRow!.umpire_pin_salt);
    expect(sessionGetText).not.toContain('umpirePinHash');
    expect(sessionGetText).not.toContain('umpirePinSalt');
  });

  it('completes match via finish-live, updates round status & leaderboard, and auto-advances scoreboard to next pending match', async () => {
    const { app, db, hostCookie } = await setupTestApp();
    openDbs.push(db);

    // full_schedule with 2 rounds so Court 1 has a Round 1 and Round 2 pending match
    const snap = await createBadmintonSession(app, hostCookie, {
      scheduleMode: 'full_schedule',
      totalRounds: 2,
      courtCount: 2,
      targetScore: 21,
      players: makePlayers(8),
    });
    const sessionId = snap.session.id;
    expect(snap.rounds).toHaveLength(2);

    const r1Court1 = snap.rounds[0].matches.find((m) => m.courtNumber === 1)!;
    const r1Court2 = snap.rounds[0].matches.find((m) => m.courtNumber === 2)!;
    const r2Court1 = snap.rounds[1].matches.find((m) => m.courtNumber === 1)!;

    await api(app, 'POST', `/api/sessions/${sessionId}/umpire-pin`, {
      cookie: hostCookie,
      body: { enabled: true, pin: '3344' },
    });
    const { cookie: umpireC1 } = await unlockUmpire(app, sessionId, '3344', 1);

    // Before finish: Court 1 scoreboard shows Round 1 Court 1 match
    const sbBefore = (await (
      await api(app, 'GET', `/api/sessions/${sessionId}/courts/1/scoreboard`, {
        cookie: umpireC1,
      })
    ).json()) as CourtScoreboardResponse;
    expect(sbBefore.auth.isUmpireForCourt).toBe(true);
    expect(sbBefore.match?.id).toBe(r1Court1.id);
    expect(sbBefore.match?.roundNumber).toBe(1);

    // Finish Round 1 Court 1 (21-15) as Umpire for Court 1
    const rallies21to15: Array<'A' | 'B'> = [
      ...Array<'A'>(21).fill('A'),
      ...Array<'B'>(15).fill('B'),
    ];
    const finishR1C1 = await api(app, 'POST', `/api/matches/${r1Court1.id}/finish-live`, {
      cookie: umpireC1,
      body: {
        detail: makeLiveDetail(r1Court1.teamA, r1Court1.teamB, rallies21to15),
      },
    });
    expect(finishR1C1.status).toBe(200);
    expect(finishR1C1.headers.get('cache-control')).toBe('no-store');
    const finish1Body = (await finishR1C1.json()) as FinishLiveMatchResponse;
    expect(finish1Body.match.status).toBe('completed');
    expect(finish1Body.match.teamAScore).toBe(21);
    expect(finish1Body.match.teamBScore).toBe(15);
    expect(finish1Body.match.scoreDetail?.endedAtMs).not.toBeNull();
    // Sibling court 2 is still pending -> round status is in_progress
    expect(finish1Body.roundStatus).toBe('in_progress');
    expect(finish1Body.leaderboard.length).toBe(4);

    // Winning Team A players have 1 win and 21 pointsFor on leaderboard
    for (const winnerId of r1Court1.teamA) {
      const entry = finish1Body.leaderboard.find((e) => e.sessionPlayerId === winnerId);
      expect(entry?.wins).toBe(1);
      expect(entry?.pointsFor).toBe(21);
      expect(entry?.pointsAgainst).toBe(15);
    }

    // Court 1 scoreboard auto-advances to Round 2 Court 1 pending match!
    const sbAfterC1Finish = (await (
      await api(app, 'GET', `/api/sessions/${sessionId}/courts/1/scoreboard`)
    ).json()) as CourtScoreboardResponse;
    expect(sbAfterC1Finish.match?.id).toBe(r2Court1.id);
    expect(sbAfterC1Finish.match?.roundNumber).toBe(2);
    expect(sbAfterC1Finish.match?.status).toBe('pending');

    // Finishing Round 1 Court 2 (as Host) marks Round 1 completed and includes all 8 players on leaderboard
    const finishR1C2 = await api(app, 'POST', `/api/matches/${r1Court2.id}/finish-live`, {
      cookie: hostCookie,
      body: {
        detail: makeLiveDetail(r1Court2.teamA, r1Court2.teamB, ['B', 'B', 'A']),
      },
    });
    expect(finishR1C2.status).toBe(200);
    const finish2Body = (await finishR1C2.json()) as FinishLiveMatchResponse;
    expect(finish2Body.roundStatus).toBe('completed');
    expect(finish2Body.leaderboard.length).toBe(8);

    // Finishing Round 2 Court 1 leaves no pending match on Court 1 -> scoreboard shows latest completed (R2 C1)
    const finishR2C1 = await api(app, 'POST', `/api/matches/${r2Court1.id}/finish-live`, {
      cookie: umpireC1,
      body: {
        detail: makeLiveDetail(r2Court1.teamA, r2Court1.teamB, ['A', 'A', 'A']),
      },
    });
    expect(finishR2C1.status).toBe(200);

    const sbFinal = (await (
      await api(app, 'GET', `/api/sessions/${sessionId}/courts/1/scoreboard`)
    ).json()) as CourtScoreboardResponse;
    expect(sbFinal.match?.id).toBe(r2Court1.id);
    expect(sbFinal.match?.status).toBe('completed');
    expect(sbFinal.match?.teamAScore).toBe(3);
    expect(sbFinal.match?.teamBScore).toBe(0);
  });

  it('omits all umpire_pin_* columns from backup export and safely re-imports with defaults', async () => {
    const { app, db, hostCookie } = await setupTestApp();
    openDbs.push(db);

    const snap = await createBadmintonSession(app, hostCookie);
    const sessionId = snap.session.id;

    await api(app, 'POST', `/api/sessions/${sessionId}/umpire-pin`, {
      cookie: hostCookie,
      body: { enabled: true, pin: '8181' },
    });

    const dbSecretRow = await db.queryOne<{
      umpire_pin_hash: string;
      umpire_pin_salt: string;
    }>('SELECT umpire_pin_hash, umpire_pin_salt FROM sessions WHERE id = ?', [sessionId]);
    expect(dbSecretRow?.umpire_pin_hash).toBeTruthy();
    expect(dbSecretRow?.umpire_pin_salt).toBeTruthy();

    const exportRes = await api(app, 'GET', '/api/backup/export', { cookie: hostCookie });
    expect(exportRes.status).toBe(200);
    const exportText = await exportRes.text();

    // Must not contain any umpire_pin_* columns or secret values
    expect(exportText).not.toContain('umpire_pin_hash');
    expect(exportText).not.toContain('umpire_pin_salt');
    expect(exportText).not.toContain('umpire_pin_version');
    expect(exportText).not.toContain(dbSecretRow!.umpire_pin_hash);
    expect(exportText).not.toContain(dbSecretRow!.umpire_pin_salt);

    const envelope = JSON.parse(exportText) as BackupEnvelopeV1;
    expect(envelope.data.sessions).toHaveLength(1);
    const exportedSession = envelope.data.sessions[0] as unknown as Record<string, unknown>;
    expect('umpire_pin_hash' in exportedSession).toBe(false);
    expect('umpire_pin_salt' in exportedSession).toBe(false);
    expect('umpire_pin_version' in exportedSession).toBe(false);

    // Re-importing the exported backup resets umpire columns cleanly to defaults
    const importRes = await api(app, 'POST', '/api/backup/import', {
      cookie: hostCookie,
      body: envelope,
    });
    expect(importRes.status).toBe(200);

    const importedRow = await db.queryOne<{
      umpire_pin_hash: string | null;
      umpire_pin_salt: string | null;
      umpire_pin_version: number;
    }>(
      'SELECT umpire_pin_hash, umpire_pin_salt, umpire_pin_version FROM sessions WHERE id = ?',
      [sessionId],
    );
    expect(importedRow).toEqual({
      umpire_pin_hash: null,
      umpire_pin_salt: null,
      umpire_pin_version: 0,
    });
  });

  it('rejects umpire-pin, umpire/unlock, live-score, and finish-live cleanly (400) for Padel sessions', async () => {
    const { app, db, hostCookie } = await setupTestApp();
    openDbs.push(db);

    const padelRes = await api(app, 'POST', '/api/sessions', {
      cookie: hostCookie,
      body: {
        title: 'Sunday Padel Social',
        sport: 'padel',
        format: 'doubles',
        genderRule: 'any',
        scheduleMode: 'americano',
        courtCount: 1,
        targetScore: 32,
        players: makePlayers(4, 'Padel'),
        generateFirstRound: true,
      },
    });
    expect(padelRes.status).toBe(201);
    const padelSnap = (await padelRes.json()) as SessionSnapshotDto;
    const padelSessionId = padelSnap.session.id;
    const padelMatch = padelSnap.rounds[0].matches[0];

    // Host POST /umpire-pin -> 400
    const pinRes = await api(app, 'POST', `/api/sessions/${padelSessionId}/umpire-pin`, {
      cookie: hostCookie,
      body: { enabled: true, pin: '1234' },
    });
    expect(pinRes.status).toBe(400);
    expect((await pinRes.json()).error.code).toBe('VALIDATION_ERROR');

    // Public POST /umpire/unlock -> 400
    const unlockRes = await api(app, 'POST', `/api/sessions/${padelSessionId}/umpire/unlock`, {
      body: { pin: '1234', courtNumber: 1 },
    });
    expect(unlockRes.status).toBe(400);
    expect((await unlockRes.json()).error.code).toBe('VALIDATION_ERROR');

    // Host PATCH /live-score -> 400
    const liveRes = await api(app, 'PATCH', `/api/matches/${padelMatch.id}/live-score`, {
      cookie: hostCookie,
      body: { detail: makeLiveDetail(padelMatch.teamA, padelMatch.teamB, ['A']) },
    });
    expect(liveRes.status).toBe(400);
    expect((await liveRes.json()).error.code).toBe('VALIDATION_ERROR');

    // Host POST /finish-live -> 400
    const finishRes = await api(app, 'POST', `/api/matches/${padelMatch.id}/finish-live`, {
      cookie: hostCookie,
      body: { detail: makeLiveDetail(padelMatch.teamA, padelMatch.teamB, ['A']) },
    });
    expect(finishRes.status).toBe(400);
    expect((await finishRes.json()).error.code).toBe('VALIDATION_ERROR');
  });

  it('rejects live-score updates exceeding score 99 with 400 VALIDATION_ERROR instead of 500', async () => {
    const { app, db, hostCookie } = await setupTestApp();
    openDbs.push(db);

    const snap = await createBadmintonSession(app, hostCookie);
    const match = snap.rounds[0].matches[0];

    const rallies100A = Array<'A'>(100).fill('A');
    const res = await api(app, 'PATCH', `/api/matches/${match.id}/live-score`, {
      cookie: hostCookie,
      body: {
        detail: makeLiveDetail(match.teamA, match.teamB, rallies100A),
        expectedRevision: 0,
      },
    });
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: { code: string; message: string } };
    expect(body.error.code).toBe('VALIDATION_ERROR');
    expect(body.error.message).toBe('Scores must be between 0 and 99.');
  });

  it('authenticates before DB lookup on live-score and finish-live (401 UNAUTHORIZED, no 404 oracle)', async () => {
    const { app, db } = await setupTestApp();
    openDbs.push(db);

    const liveRes = await api(app, 'PATCH', '/api/matches/nonexistent-id/live-score', {
      body: {},
    });
    expect(liveRes.status).toBe(401);
    expect((await liveRes.json()).error.code).toBe('UNAUTHORIZED');

    const finishRes = await api(app, 'POST', '/api/matches/nonexistent-id/finish-live', {
      body: {},
    });
    expect(finishRes.status).toBe(401);
    expect((await finishRes.json()).error.code).toBe('UNAUTHORIZED');
  });

  it('rejects direct cryptographic cross-cookie replay between brm_host and brm_umpire (401)', async () => {
    for (const sessionSecret of ['umpire-scoreboard-test-secret', '']) {
      const { app, db, hostCookie } = await setupTestApp({ sessionSecret });
      openDbs.push(db);

      const snap = await createBadmintonSession(app, hostCookie);
      const sessionId = snap.session.id;
      const match = snap.rounds[0].matches.find((m) => m.courtNumber === 1)!;

      await api(app, 'POST', `/api/sessions/${sessionId}/umpire-pin`, {
        cookie: hostCookie,
        body: { enabled: true, pin: '4545' },
      });
      const { cookie: umpireCookie } = await unlockUmpire(app, sessionId, '4545', 1);

      const hostToken = hostCookie.slice('brm_host='.length);
      const umpireToken = umpireCookie.slice('brm_umpire='.length);
      expect(hostToken.length).toBeGreaterThan(0);
      expect(umpireToken.length).toBeGreaterThan(0);

      // Replaying umpire token inside brm_host cookie must fail with 401 on Host-only endpoints
      const replayUmpireAsHost = await api(app, 'GET', '/api/payment-accounts', {
        cookie: `brm_host=${umpireToken}`,
      });
      expect(replayUmpireAsHost.status).toBe(401);
      expect((await replayUmpireAsHost.json()).error.code).toBe('UNAUTHORIZED');

      const replayUmpireAsHostPin = await api(
        app,
        'POST',
        `/api/sessions/${sessionId}/umpire-pin`,
        {
          cookie: `brm_host=${umpireToken}`,
          body: { enabled: false },
        },
      );
      expect(replayUmpireAsHostPin.status).toBe(401);
      expect((await replayUmpireAsHostPin.json()).error.code).toBe('UNAUTHORIZED');

      // Replaying host token inside brm_umpire cookie must fail with 401 on live-score
      const replayHostAsUmpire = await api(app, 'PATCH', `/api/matches/${match.id}/live-score`, {
        cookie: `brm_umpire=${hostToken}`,
        body: {
          detail: makeLiveDetail(match.teamA, match.teamB, ['A']),
          expectedRevision: 0,
        },
      });
      expect(replayHostAsUmpire.status).toBe(401);
      expect((await replayHostAsUmpire.json()).error.code).toBe('UNAUTHORIZED');
    }
  });
});
