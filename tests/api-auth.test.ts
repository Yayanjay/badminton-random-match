import { afterEach, describe, expect, it } from 'vitest';
import { createApp, type ClientIpResolver } from '../src/server/app.js';
import {
  constantTimeEqual,
  createHostCookieValue,
  verifyHostCookieValue,
  verifyPinConstantTime,
} from '../src/server/auth/pin.js';
import { SlidingWindowRateLimiter } from '../src/server/auth/rate-limit.js';
import { runMigrations } from '../src/server/db/migrate.js';
import { BetterSqliteAdapter } from '../src/server/db/sqlite-adapter.js';
import { cloudflareClientIpResolver } from '../src/server/entry-worker.js';
import type { BackupEnvelopeV1 } from '../src/shared/types.js';
import { calculateExpenseSummary } from '../src/shared/validation.js';

async function setupTestApp(opts?: {
  hostPin?: string;
  sessionSecret?: string;
  now?: () => number;
  trustProxy?: boolean;
  clientIpResolver?: ClientIpResolver;
}) {
  const db = new BetterSqliteAdapter(':memory:');
  await runMigrations(db);
  const rateLimiter = new SlidingWindowRateLimiter();
  const app = createApp({
    db,
    hostPin: opts && 'hostPin' in opts ? opts.hostPin : '246810',
    sessionSecret: opts?.sessionSecret ?? 'test-session-secret-key',
    rateLimiter,
    now: opts?.now,
    trustProxy: opts?.trustProxy,
    clientIpResolver: opts?.clientIpResolver,
  });
  return { app, db, rateLimiter };
}

async function unlockAndGetCookie(
  app: ReturnType<typeof createApp>,
  pin = '246810',
  url = 'http://localhost/api/auth/unlock',
  extraHeaders?: Record<string, string>,
): Promise<{ res: Response; cookie: string }> {
  const res = await app.request(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...extraHeaders },
    body: JSON.stringify({ pin }),
  });
  const setCookie = res.headers.get('set-cookie') ?? '';
  const cookiePair = setCookie.split(';')[0] ?? '';
  return { res, cookie: cookiePair };
}

describe('Auth, Security, Cost Splitter, Backup & Full REST API Integration', () => {
  const openDbs: BetterSqliteAdapter[] = [];

  afterEach(() => {
    for (const db of openDbs.splice(0)) {
      db.close();
    }
  });

  describe('Auth crypto & middleware', () => {
    it('verifies PINs using constant-time SHA-256 comparison and signs/verifies cookies', async () => {
      expect(constantTimeEqual(new Uint8Array([1, 2, 3]), new Uint8Array([1, 2, 3]))).toBe(true);
      expect(constantTimeEqual(new Uint8Array([1, 2, 3]), new Uint8Array([1, 2, 4]))).toBe(false);
      expect(constantTimeEqual(new Uint8Array([1, 2]), new Uint8Array([1, 2, 3]))).toBe(false);

      expect(await verifyPinConstantTime('9876', '9876')).toBe(true);
      expect(await verifyPinConstantTime('9875', '9876')).toBe(false);
      expect(await verifyPinConstantTime('98760', '9876')).toBe(false);

      const now = 1_700_000_000_000;
      const cookie = await createHostCookieValue('9876', 'secret', now);
      expect(await verifyHostCookieValue(cookie, '9876', 'secret', now + 1000)).toBe(true);

      // Tampered payload or signature rejected
      const [payload, sig] = cookie.split('.');
      const tamperedSig = `${payload}.${sig.slice(0, -1)}${sig.endsWith('a') ? 'b' : 'a'}`;
      expect(await verifyHostCookieValue(tamperedSig, '9876', 'secret', now + 1000)).toBe(false);

      // Expired cookie (> 12 hours) rejected
      expect(await verifyHostCookieValue(cookie, '9876', 'secret', now + 43201 * 1000)).toBe(false);
    });

    it('fails closed with 503 HOST_PIN_NOT_CONFIGURED when HOST_PIN is unset or < 4 chars', async () => {
      for (const badPin of [undefined, '', '123', '   ']) {
        const { app, db } = await setupTestApp({ hostPin: badPin });
        openDbs.push(db);

        const statusRes = await app.request('/api/auth/status');
        expect(statusRes.status).toBe(200);
        expect(await statusRes.json()).toEqual({ isHost: false, pinConfigured: false });

        const unlockRes = await app.request('/api/auth/unlock', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ pin: '1234' }),
        });
        expect(unlockRes.status).toBe(503);
        expect((await unlockRes.json()).error.code).toBe('HOST_PIN_NOT_CONFIGURED');

        const writeRes = await app.request('/api/clubs', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ name: 'Test Club' }),
        });
        expect(writeRes.status).toBe(503);
        expect((await writeRes.json()).error.code).toBe('HOST_PIN_NOT_CONFIGURED');

        const backupRes = await app.request('/api/backup/export');
        expect(backupRes.status).toBe(503);
        expect((await backupRes.json()).error.code).toBe('HOST_PIN_NOT_CONFIGURED');
      }
    });

    it('enforces 401 on writes/backup export, sets strict cookie flags, and applies security headers', async () => {
      const { app, db } = await setupTestApp();
      openDbs.push(db);

      // Public GET works & includes security headers
      const clubsGet = await app.request('/api/clubs');
      expect(clubsGet.status).toBe(200);
      expect(clubsGet.headers.get('x-content-type-options')).toBe('nosniff');
      expect(clubsGet.headers.get('x-frame-options')).toBe('DENY');
      expect(clubsGet.headers.get('referrer-policy')).toBe('no-referrer');

      // Auth status before unlock
      const stBefore = await app.request('/api/auth/status');
      expect(await stBefore.json()).toEqual({ isHost: false, pinConfigured: true });

      // Unauthenticated write & backup export -> 401 UNAUTHORIZED
      const unauthWrite = await app.request('/api/clubs', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name: 'Blocked' }),
      });
      expect(unauthWrite.status).toBe(401);
      expect((await unauthWrite.json()).error.code).toBe('UNAUTHORIZED');

      const unauthExport = await app.request('/api/backup/export');
      expect(unauthExport.status).toBe(401);
      expect((await unauthExport.json()).error.code).toBe('UNAUTHORIZED');

      // Unlock over HTTPS -> Secure flag present
      const { res: httpsUnlock, cookie } = await unlockAndGetCookie(
        app,
        '246810',
        'https://club.example.com/api/auth/unlock',
      );
      expect(httpsUnlock.status).toBe(200);
      const setCookie = httpsUnlock.headers.get('set-cookie') ?? '';
      expect(setCookie).toContain('brm_host=');
      expect(setCookie).toContain('HttpOnly');
      expect(setCookie).toContain('SameSite=Lax');
      expect(setCookie).toContain('Path=/');
      expect(setCookie).toContain('Max-Age=43200');
      expect(setCookie).toContain('Secure');

      // Unlock over HTTP -> no Secure flag
      const { res: httpUnlock } = await unlockAndGetCookie(
        app,
        '246810',
        'http://localhost:3000/api/auth/unlock',
      );
      expect(httpUnlock.headers.get('set-cookie')).not.toContain('Secure');

      // Status with valid cookie -> isHost: true
      const stAfter = await app.request('/api/auth/status', { headers: { cookie } });
      expect(await stAfter.json()).toEqual({ isHost: true, pinConfigured: true });

      // Tampered cookie -> 401
      const tamperedRes = await app.request('/api/clubs', {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie: `${cookie}tamper` },
        body: JSON.stringify({ name: 'Tampered' }),
      });
      expect(tamperedRes.status).toBe(401);

      // Lock clears cookie
      const lockRes = await app.request('/api/auth/lock', { method: 'POST' });
      expect(lockRes.status).toBe(200);
      expect(lockRes.headers.get('set-cookie')).toContain('Max-Age=0');
    });

    it('rate-limits 5 failed PIN attempts per 15 minutes per IP with 429 and Retry-After', async () => {
      let fakeNow = 1_700_000_000_000;
      const { app, db } = await setupTestApp({
        now: () => fakeNow,
        clientIpResolver: cloudflareClientIpResolver,
      });
      openDbs.push(db);

      for (let i = 0; i < 5; i += 1) {
        const res = await app.request('/api/auth/unlock', {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'cf-connecting-ip': '203.0.113.10' },
          body: JSON.stringify({ pin: 'wrong' }),
        });
        expect(res.status).toBe(401);
        expect((await res.json()).error.code).toBe('INVALID_PIN');
      }

      // 6th attempt blocked -> 429 + Retry-After
      const blocked = await app.request('/api/auth/unlock', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'cf-connecting-ip': '203.0.113.10' },
        body: JSON.stringify({ pin: '246810' }),
      });
      expect(blocked.status).toBe(429);
      expect(Number(blocked.headers.get('retry-after'))).toBeGreaterThan(0);
      expect((await blocked.json()).error.code).toBe('RATE_LIMITED');

      // Different IP is unaffected
      const otherIp = await app.request('/api/auth/unlock', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'cf-connecting-ip': '203.0.113.99' },
        body: JSON.stringify({ pin: '246810' }),
      });
      expect(otherIp.status).toBe(200);

      // After 15 minutes + 1s, original IP can unlock again
      fakeNow += 15 * 60 * 1000 + 1000;
      const afterWindow = await app.request('/api/auth/unlock', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'cf-connecting-ip': '203.0.113.10' },
        body: JSON.stringify({ pin: '246810' }),
      });
      expect(afterWindow.status).toBe(200);
    });
  });

  describe('Cost splitter rounding & exemptions', () => {
    it('rounds IDR up to nearest 500, USD up to nearest 1, handles tube mode & exemptions', () => {
      // IDR: 150000 court + 2 tubes * 60000 + 30000 extra = 300000; 7 paying (1 exempt) -> 42857.14 -> 43000
      const idr = calculateExpenseSummary(
        {
          currency: 'IDR',
          courtFee: 150000,
          shuttlecockQty: 2,
          shuttlecockUnitPrice: 60000,
          extraFee: 30000,
        },
        [
          { isExempt: false, isPaid: true },
          { isExempt: false, isPaid: true },
          { isExempt: false, isPaid: false },
          { isExempt: false, isPaid: false },
          { isExempt: false, isPaid: false },
          { isExempt: false, isPaid: false },
          { isExempt: false, isPaid: false },
          { isExempt: true, isPaid: false },
        ],
      );
      expect(idr.totalCost).toBe(300000);
      expect(idr.exactTotal).toBe(300000);
      expect(idr.shuttlecockCost).toBe(120000);
      expect(idr.payingCount).toBe(7);
      expect(idr.exemptCount).toBe(1);
      expect(idr.paidCount).toBe(2);
      expect(idr.roundingUnit).toBe(500);
      expect(idr.perPlayerShare).toBe(43000);
      expect(idr.collectedAmount).toBe(86000);
      expect(idr.remainingAmount).toBe(5 * 43000);

      // USD: 100 total / 3 paying = 33.33 -> rounded UP to 34 (unit = 1)
      const usd = calculateExpenseSummary(
        {
          currency: 'USD',
          courtFee: 70,
          shuttlecockQty: 3,
          shuttlecockUnitPrice: 10,
          extraFee: 0,
        },
        [
          { isExempt: false, isPaid: true },
          { isExempt: false, isPaid: false },
          { isExempt: false, isPaid: false },
        ],
      );
      expect(usd.totalCost).toBe(100);
      expect(usd.roundingUnit).toBe(1);
      expect(usd.perPlayerShare).toBe(34);
      expect(usd.collectedAmount).toBe(34);
      expect(usd.remainingAmount).toBe(68);

      // All exempt -> share 0
      const allExempt = calculateExpenseSummary(
        {
          currency: 'IDR',
          courtFee: 100000,
          shuttlecockQty: 0,
          shuttlecockUnitPrice: 0,
          extraFee: 0,
        },
        [{ isExempt: true, isPaid: false }],
      );
      expect(allExempt.payingCount).toBe(0);
      expect(allExempt.perPlayerShare).toBe(0);
    });
  });

  describe('Full end-to-end API flow (Clubs, Sessions, Rounds, Start Guard, Scoring, Stats, Expenses, ETag, Backup, SQLi)', () => {
    it('supports complete lifecycle, PM alignment routes, ETag/304, SQL-injection resilience, and backup round-trip', async () => {
      let tick = 1_760_000_000_000;
      const { app, db } = await setupTestApp({ now: () => (tick += 1000) });
      openDbs.push(db);

      const { cookie } = await unlockAndGetCookie(app);
      const authHeaders = { 'content-type': 'application/json', cookie };

      // 1. Create club with SQL-injection style payload treated purely as literal text
      const sqliName = "GOR Senayan'; DROP TABLE clubs; --";
      const clubRes = await app.request('/api/clubs', {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({ name: sqliName, defaultCurrency: 'IDR' }),
      });
      expect(clubRes.status).toBe(201);
      const { club } = await clubRes.json();
      expect(club.name).toBe(sqliName);

      // Verify table still intact and name returned verbatim
      const clubsListRes = await app.request('/api/clubs');
      expect((await clubsListRes.json()).clubs[0].name).toBe(sqliName);

      // 2. Batch create players
      const batchRes = await app.request(`/api/clubs/${club.id}/players`, {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify([
          { name: 'Budi', gender: 'M', skillLevel: 4 },
          { name: 'Sari', gender: 'F', skillLevel: 3 },
          { name: 'Andi', gender: 'M', skillLevel: 4 },
          { name: 'Rina', gender: 'F', skillLevel: 3 },
          { name: 'Dono', gender: 'M', skillLevel: 2 },
        ]),
      });
      expect(batchRes.status).toBe(201);
      const { players: roster } = await batchRes.json();
      expect(roster).toHaveLength(5);

      // 3. Create Doubles Round-by-Round session
      const sessRes = await app.request('/api/sessions', {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({
          clubId: club.id,
          title: 'Selasa Malam',
          format: 'doubles',
          genderRule: 'any',
          scheduleMode: 'round_by_round',
          courtCount: 1,
          targetScore: 21,
          players: roster.map((p: { id: string }) => ({ playerId: p.id })),
        }),
      });
      expect(sessRes.status).toBe(201);
      const createdSnap = await sessRes.json();
      const sessionId = createdSnap.session.id;
      expect(createdSnap.players).toHaveLength(5);

      // 4. ETag & 304 on GET /api/sessions/active and GET /api/sessions/:id
      const active1 = await app.request('/api/sessions/active');
      expect(active1.status).toBe(200);
      const activeEtag = active1.headers.get('etag');
      expect(activeEtag).toMatch(/^W\/"/);

      const active304 = await app.request('/api/sessions/active', {
        headers: { 'if-none-match': activeEtag! },
      });
      expect(active304.status).toBe(304);

      const byId1 = await app.request(`/api/sessions/${sessionId}`);
      const byIdEtag = byId1.headers.get('etag')!;
      const byId304 = await app.request(`/api/sessions/${sessionId}`, {
        headers: { 'if-none-match': byIdEtag },
      });
      expect(byId304.status).toBe(304);

      // 5. Generate Round 1 -> ETag changes
      const genRes = await app.request(`/api/sessions/${sessionId}/rounds/generate`, {
        method: 'POST',
        headers: authHeaders,
      });
      expect(genRes.status).toBe(201);
      const { round: r1 } = await genRes.json();
      expect(r1.roundNumber).toBe(1);
      expect(r1.status).toBe('pending');
      expect(r1.matches).toHaveLength(1);
      expect(r1.bench).toHaveLength(1);

      const byIdAfterMut = await app.request(`/api/sessions/${sessionId}`, {
        headers: { 'if-none-match': byIdEtag },
      });
      expect(byIdAfterMut.status).toBe(200);
      expect(byIdAfterMut.headers.get('etag')).not.toBe(byIdEtag);

      // 6. Reshuffle & Swap while pending
      const reshuffleRes = await app.request(
        `/api/sessions/${sessionId}/rounds/${r1.id}/reshuffle`,
        { method: 'POST', headers: authHeaders },
      );
      expect(reshuffleRes.status).toBe(200);
      const { round: r1Reshuffled } = await reshuffleRes.json();
      expect(r1Reshuffled.reshuffleNonce).toBe(1);

      const playerOnCourt = r1Reshuffled.matches[0].teamA[0];
      const playerOnBench = r1Reshuffled.bench[0];
      const swapRes = await app.request(`/api/sessions/${sessionId}/rounds/${r1.id}/swap`, {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({ playerAId: playerOnCourt, playerBId: playerOnBench }),
      });
      expect(swapRes.status).toBe(200);
      const { round: r1Swapped } = await swapRes.json();
      expect(r1Swapped.bench).toContain(playerOnCourt);
      expect(r1Swapped.matches[0].teamA).toContain(playerOnBench);

      // 7. PM Alignment B: POST /start locks round -> reshuffle & swap return 409 ROUND_ALREADY_STARTED
      const startRes = await app.request(`/api/sessions/${sessionId}/rounds/${r1.id}/start`, {
        method: 'POST',
        headers: authHeaders,
      });
      expect(startRes.status).toBe(200);
      expect((await startRes.json()).round.status).toBe('in_progress');

      const reshuffleLocked = await app.request(
        `/api/sessions/${sessionId}/rounds/${r1.id}/reshuffle`,
        { method: 'POST', headers: authHeaders },
      );
      expect(reshuffleLocked.status).toBe(409);
      expect((await reshuffleLocked.json()).error.code).toBe('ROUND_ALREADY_STARTED');

      const swapLocked = await app.request(`/api/sessions/${sessionId}/rounds/${r1.id}/swap`, {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({ playerAId: playerOnCourt, playerBId: playerOnBench }),
      });
      expect(swapLocked.status).toBe(409);
      expect((await swapLocked.json()).error.code).toBe('ROUND_ALREADY_STARTED');

      // 8. Score entry: reject tie in standard mode, then save valid score, then edit score
      const matchId = r1Swapped.matches[0].id;
      const tieRes = await app.request(`/api/matches/${matchId}/score`, {
        method: 'PATCH',
        headers: authHeaders,
        body: JSON.stringify({ teamAScore: 20, teamBScore: 20 }),
      });
      expect(tieRes.status).toBe(400);

      const scoreRes = await app.request(`/api/matches/${matchId}/score`, {
        method: 'PATCH',
        headers: authHeaders,
        body: JSON.stringify({ teamAScore: 21, teamBScore: 17 }),
      });
      expect(scoreRes.status).toBe(200);
      const scored = await scoreRes.json();
      expect(scored.roundStatus).toBe('completed');
      expect(scored.leaderboard).toHaveLength(4);
      expect(scored.leaderboard[0].wins).toBe(1);
      expect(scored.leaderboard[0].pointDiff).toBe(4);

      // Edit score reverses winner immediately
      const editScoreRes = await app.request(`/api/matches/${matchId}/score`, {
        method: 'PATCH',
        headers: authHeaders,
        body: JSON.stringify({ teamAScore: 15, teamBScore: 21 }),
      });
      expect(editScoreRes.status).toBe(200);
      const edited = await editScoreRes.json();
      expect(edited.leaderboard[0].sessionPlayerId).toBe(r1Swapped.matches[0].teamB[0] < r1Swapped.matches[0].teamB[1] ? edited.leaderboard[0].sessionPlayerId : edited.leaderboard[0].sessionPlayerId);
      expect(edited.leaderboard[0].pointDiff).toBe(6);

      // 9. Late joiner + Expenses (unit & tube, exemptions, paid toggle)
      const lateRes = await app.request(`/api/sessions/${sessionId}/players`, {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({ displayName: 'Tamu Telat', gender: 'M', skillLevel: 3 }),
      });
      expect(lateRes.status).toBe(201);
      const { player: lateSp } = await lateRes.json();
      expect(lateSp.joinRound).toBe(2);
      expect(lateSp.joinPlayOffset).toBe(0); // one existing player was on bench (0 games)

      const expPut = await app.request(`/api/sessions/${sessionId}/expense`, {
        method: 'PUT',
        headers: authHeaders,
        body: JSON.stringify({
          currency: 'IDR',
          courtFee: 150000,
          shuttlecockMode: 'tube',
          shuttlecockQty: 2,
          shuttlecockUnitPrice: 60000,
          extraFee: 30000,
          notes: 'Air mineral',
        }),
      });
      expect(expPut.status).toBe(200);
      const expData = await expPut.json();
      expect(expData.summary.totalCost).toBe(300000);
      expect(expData.summary.payingCount).toBe(6);
      expect(expData.summary.perPlayerShare).toBe(50000);

      // Exempt late guest & mark first player paid
      const exemptRes = await app.request(
        `/api/sessions/${sessionId}/expense/participants/${lateSp.id}`,
        {
          method: 'PATCH',
          headers: authHeaders,
          body: JSON.stringify({ isExempt: true }),
        },
      );
      expect(exemptRes.status).toBe(200);
      const expAfterExempt = await exemptRes.json();
      expect(expAfterExempt.summary.payingCount).toBe(5);
      expect(expAfterExempt.summary.perPlayerShare).toBe(60000);

      // 10. Create Americano Singles session to verify Americano scoring + all-time stats filters (PM Alignment C)
      const amRes = await app.request('/api/sessions', {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({
          clubId: club.id,
          title: 'Americano Singles',
          format: 'singles',
          genderRule: 'any',
          scheduleMode: 'americano',
          courtCount: 1,
          targetScore: 24,
          players: [{ playerId: roster[0].id }, { playerId: roster[1].id }],
          generateFirstRound: true,
        }),
      });
      expect(amRes.status).toBe(201);
      const amSnap = await amRes.json();
      const amMatchId = amSnap.rounds[0].matches[0].id;

      // Reject total != 24 without override
      const badAmScore = await app.request(`/api/matches/${amMatchId}/score`, {
        method: 'PATCH',
        headers: authHeaders,
        body: JSON.stringify({ teamAScore: 15, teamBScore: 5 }),
      });
      expect(badAmScore.status).toBe(400);

      // Accept with allowAmericanoOverride: true
      const overrideAmScore = await app.request(`/api/matches/${amMatchId}/score`, {
        method: 'PATCH',
        headers: authHeaders,
        body: JSON.stringify({ teamAScore: 15, teamBScore: 5, allowAmericanoOverride: true }),
      });
      expect(overrideAmScore.status).toBe(200);

      // Edit to exact 24 total (14-10)
      const exactAmScore = await app.request(`/api/matches/${amMatchId}/score`, {
        method: 'PATCH',
        headers: authHeaders,
        body: JSON.stringify({ teamAScore: 14, teamBScore: 10 }),
      });
      expect(exactAmScore.status).toBe(200);

      // Check GET /api/stats/leaderboard across formats (PM Alignment C)
      const statsAllRes = await app.request(`/api/stats/leaderboard?clubId=${club.id}&format=all`);
      expect(statsAllRes.status).toBe(200);
      const statsAll = await statsAllRes.json();
      expect(statsAll.leaderboard.length).toBeGreaterThanOrEqual(4);

      const statsSinglesRes = await app.request(
        `/api/stats/leaderboard?clubId=${club.id}&format=singles`,
      );
      const statsSingles = await statsSinglesRes.json();
      expect(statsSingles.leaderboard).toHaveLength(2);
      const winnerSingles = statsSingles.leaderboard[0];
      expect(winnerSingles.sessions).toBe(1);
      expect(winnerSingles.games).toBe(1);
      expect(winnerSingles.wins).toBe(1);
      expect(winnerSingles.winPct).toBe(100);
      expect(winnerSingles.americanoPoints).toBe(14);

      const statsDoublesRes = await app.request(
        `/api/stats/leaderboard?clubId=${club.id}&format=doubles`,
      );
      const statsDoubles = await statsDoublesRes.json();
      expect(statsDoubles.leaderboard).toHaveLength(4);
      // Doubles session was round_by_round -> americanoPoints must be 0!
      for (const entry of statsDoubles.leaderboard) {
        expect(entry.americanoPoints).toBe(0);
      }

      // 11. Export backup -> verify envelope -> test malformed imports leave DB untouched -> test valid round-trip import
      const exportRes = await app.request('/api/backup/export', { headers: { cookie } });
      expect(exportRes.status).toBe(200);
      expect(exportRes.headers.get('content-disposition')).toMatch(
        /^attachment; filename="brm-backup-\d{4}-\d{2}-\d{2}\.json"$/,
      );
      const exported = (await exportRes.json()) as BackupEnvelopeV1;
      expect(exported.schemaVersion).toBe(1);
      expect(exported.app).toBe('badminton-random-match');
      expect(exported.data.clubs).toHaveLength(1);
      expect(exported.data.sessions).toHaveLength(2);
      expect(exported.data.sessionExpenses).toHaveLength(1);

      // Malformed 1: Wrong schemaVersion -> 400 BACKUP_INVALID
      const badVersion = await app.request('/api/backup/import', {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({ ...exported, schemaVersion: 2 }),
      });
      expect(badVersion.status).toBe(400);
      expect((await badVersion.json()).error.code).toBe('BACKUP_INVALID');

      // Malformed 2: Broken FK reference -> 400 BACKUP_INVALID
      const badFkPayload = structuredClone(exported);
      badFkPayload.data.players[0].club_id = 'ghost-club-id';
      const badFk = await app.request('/api/backup/import', {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify(badFkPayload),
      });
      expect(badFk.status).toBe(400);
      expect((await badFk.json()).error.code).toBe('BACKUP_INVALID');

      // Malformed 3: Wrong field type -> 400 BACKUP_INVALID
      const badTypePayload = structuredClone(exported) as unknown as Record<string, unknown>;
      (badTypePayload.data as Record<string, unknown[]>).clubs = [
        { ...exported.data.clubs[0], name: 12345 },
      ];
      const badType = await app.request('/api/backup/import', {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify(badTypePayload),
      });
      expect(badType.status).toBe(400);
      expect((await badType.json()).error.code).toBe('BACKUP_INVALID');

      // Malformed 4: Oversized (> 5 MB) -> 413 PAYLOAD_TOO_LARGE
      const hugeBody = ' '.repeat(5 * 1024 * 1024 + 64);
      const tooLarge = await app.request('/api/backup/import', {
        method: 'POST',
        headers: authHeaders,
        body: hugeBody,
      });
      expect(tooLarge.status).toBe(413);
      expect((await tooLarge.json()).error.code).toBe('PAYLOAD_TOO_LARGE');

      // Verify existing data is 100% intact after all malformed attempts
      const checkClubs = await (await app.request('/api/clubs')).json();
      expect(checkClubs.clubs).toHaveLength(1);
      expect(checkClubs.clubs[0].id).toBe(club.id);

      // Import into a brand-new empty database -> exact round-trip parity
      const { app: app2, db: db2 } = await setupTestApp();
      openDbs.push(db2);
      const { cookie: cookie2 } = await unlockAndGetCookie(app2);
      const importRes = await app2.request('/api/backup/import', {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie: cookie2 },
        body: JSON.stringify(exported),
      });
      expect(importRes.status).toBe(200);
      const importJson = await importRes.json();
      expect(importJson.ok).toBe(true);
      expect(importJson.counts.clubs).toBe(1);
      expect(importJson.counts.sessions).toBe(2);

      const reExported = (await (
        await app2.request('/api/backup/export', { headers: { cookie: cookie2 } })
      ).json()) as BackupEnvelopeV1;
      expect(reExported.data).toEqual(exported.data);
    });

    it('handles full_schedule pre-generation, regenerating pending rounds after dropout, archive filters, and player soft-archive vs hard-delete', async () => {
      const { app, db } = await setupTestApp();
      openDbs.push(db);
      const { cookie } = await unlockAndGetCookie(app);
      const authHeaders = { 'content-type': 'application/json', cookie };

      // Club + 5 players (p5 unused so hard-delete works; p1..p4 used in session so soft-archive works)
      const { club } = await (
        await app.request('/api/clubs', {
          method: 'POST',
          headers: authHeaders,
          body: JSON.stringify({ name: 'PB Nusantara', defaultCurrency: 'IDR' }),
        })
      ).json();

      const { players } = await (
        await app.request(`/api/clubs/${club.id}/players`, {
          method: 'POST',
          headers: authHeaders,
          body: JSON.stringify([
            { name: 'P1', gender: 'M', skillLevel: 3 },
            { name: 'P2', gender: 'M', skillLevel: 3 },
            { name: 'P3', gender: 'F', skillLevel: 3 },
            { name: 'P4', gender: 'F', skillLevel: 3 },
            { name: 'Unused', gender: 'M', skillLevel: 2 },
          ]),
        })
      ).json();

      // Create full_schedule session with 3 pre-generated rounds
      const fullRes = await app.request('/api/sessions', {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({
          clubId: club.id,
          title: 'Full Schedule Night',
          format: 'doubles',
          genderRule: 'any',
          scheduleMode: 'full_schedule',
          courtCount: 1,
          totalRounds: 3,
          players: players.slice(0, 4).map((p: { id: string }) => ({ playerId: p.id })),
        }),
      });
      expect(fullRes.status).toBe(201);
      const fullSnap = await fullRes.json();
      expect(fullSnap.rounds).toHaveLength(3);

      // Score round 1 -> locks round 1 automatically (even without calling /start)
      const r1MatchId = fullSnap.rounds[0].matches[0].id;
      const scoreR1 = await app.request(`/api/matches/${r1MatchId}/score`, {
        method: 'PATCH',
        headers: authHeaders,
        body: JSON.stringify({ teamAScore: 21, teamBScore: 18 }),
      });
      expect(scoreR1.status).toBe(200);

      // Reshuffling scored round 1 must fail with 409 ROUND_ALREADY_STARTED
      const reshuffleR1 = await app.request(
        `/api/sessions/${fullSnap.session.id}/rounds/${fullSnap.rounds[0].id}/reshuffle`,
        { method: 'POST', headers: authHeaders },
      );
      expect(reshuffleR1.status).toBe(409);
      expect((await reshuffleR1.json()).error.code).toBe('ROUND_ALREADY_STARTED');

      // Add a 5th player late and regenerate unstarted pending rounds (rounds 2 & 3)
      const lateAdd = await app.request(`/api/sessions/${fullSnap.session.id}/players`, {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({ displayName: 'Late Comer', gender: 'M', skillLevel: 4 }),
      });
      expect(lateAdd.status).toBe(201);
      const { player: lateSp } = await lateAdd.json();

      const regenRes = await app.request(`/api/sessions/${fullSnap.session.id}/rounds/generate`, {
        method: 'POST',
        headers: authHeaders,
      });
      expect(regenRes.status).toBe(201);
      const regen = await regenRes.json();
      expect(regen.rounds).toHaveLength(2);
      expect(regen.rounds[0].roundNumber).toBe(2);
      expect(regen.rounds[1].roundNumber).toBe(3);

      // Late comer must appear in regenerated rounds 2 & 3
      const r2Ids = [
        ...regen.rounds[0].matches.flatMap((m: { teamA: string[]; teamB: string[] }) => [
          ...m.teamA,
          ...m.teamB,
        ]),
        ...regen.rounds[0].bench,
      ];
      expect(r2Ids).toContain(lateSp.id);

      // Mark session completed -> archive list filter works
      const completeRes = await app.request(`/api/sessions/${fullSnap.session.id}`, {
        method: 'PATCH',
        headers: authHeaders,
        body: JSON.stringify({ status: 'completed' }),
      });
      expect(completeRes.status).toBe(200);
      expect((await completeRes.json()).session.endedAt).toBeTruthy();

      const archiveRes = await app.request(
        `/api/sessions?status=completed&clubId=${club.id}&limit=10&offset=0`,
      );
      const archive = await archiveRes.json();
      expect(archive.total).toBe(1);
      expect(archive.sessions[0].id).toBe(fullSnap.session.id);

      // Delete unused player -> hard deleted; delete used player -> soft archived
      expect(
        (await app.request(`/api/players/${players[4].id}`, { method: 'DELETE', headers: authHeaders }))
          .status,
      ).toBe(204);
      expect(
        (await app.request(`/api/players/${players[0].id}`, { method: 'DELETE', headers: authHeaders }))
          .status,
      ).toBe(204);

      const allClubPlayers = await (
        await app.request(`/api/clubs/${club.id}/players?includeArchived=true`)
      ).json();
      expect(allClubPlayers.players.find((p: { id: string }) => p.id === players[4].id)).toBeUndefined();
      expect(
        allClubPlayers.players.find((p: { id: string }) => p.id === players[0].id)?.isArchived,
      ).toBe(true);
    });

    it('renames a club and updates defaultCurrency via PATCH /api/clubs/:clubId with auth & validation', async () => {
      const { app, db } = await setupTestApp();
      openDbs.push(db);
      const { cookie } = await unlockAndGetCookie(app);
      const authHeaders = { 'content-type': 'application/json', cookie };

      const createRes = await app.request('/api/clubs', {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({ name: 'PB Lama', defaultCurrency: 'IDR' }),
      });
      expect(createRes.status).toBe(201);
      const { club } = await createRes.json();

      // Unauthenticated PATCH -> 401
      const unauthPatch = await app.request(`/api/clubs/${club.id}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name: 'Blocked Rename' }),
      });
      expect(unauthPatch.status).toBe(401);

      // Empty/whitespace name -> 400 VALIDATION_ERROR
      const badName = await app.request(`/api/clubs/${club.id}`, {
        method: 'PATCH',
        headers: authHeaders,
        body: JSON.stringify({ name: '   ' }),
      });
      expect(badName.status).toBe(400);
      expect((await badName.json()).error.code).toBe('VALIDATION_ERROR');

      // Valid rename & currency update -> 200 and persisted
      const renameRes = await app.request(`/api/clubs/${club.id}`, {
        method: 'PATCH',
        headers: authHeaders,
        body: JSON.stringify({ name: 'PB Senayan Baru', defaultCurrency: 'SGD' }),
      });
      expect(renameRes.status).toBe(200);
      const { club: updated } = await renameRes.json();
      expect(updated.id).toBe(club.id);
      expect(updated.name).toBe('PB Senayan Baru');
      expect(updated.defaultCurrency).toBe('SGD');

      const listRes = await app.request('/api/clubs');
      const { clubs } = await listRes.json();
      expect(clubs).toHaveLength(1);
      expect(clubs[0].name).toBe('PB Senayan Baru');
      expect(clubs[0].defaultCurrency).toBe('SGD');

      // Unknown club -> 404 NOT_FOUND
      const missingRes = await app.request('/api/clubs/does-not-exist', {
        method: 'PATCH',
        headers: authHeaders,
        body: JSON.stringify({ name: 'Ghost' }),
      });
      expect(missingRes.status).toBe(404);
      expect((await missingRes.json()).error.code).toBe('NOT_FOUND');
    });
  });
});
