import { afterEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/server/app.js';
import { SlidingWindowRateLimiter } from '../src/server/auth/rate-limit.js';
import type { DbAdapter, SqlParam, SqlStatement } from '../src/server/db/adapter.js';
import { runMigrations } from '../src/server/db/migrate.js';
import { BetterSqliteAdapter } from '../src/server/db/sqlite-adapter.js';
import { RoundsRepository } from '../src/server/repositories/rounds.repo.js';
import { generateCourtMatch } from '../src/shared/matchmaking/engine.js';
import { pairKey } from '../src/shared/matchmaking/scoring.js';
import type {
  BackupEnvelopeV1,
  MatchmakingConfig,
  MatchmakingPlayer,
  RoundDto,
  SessionSnapshotDto,
} from '../src/shared/types.js';

async function setupTestApp() {
  const db = new BetterSqliteAdapter(':memory:');
  await runMigrations(db);
  let tick = 1_765_700_000_000;
  const app = createApp({
    db,
    hostPin: '246810',
    sessionSecret: 'per-court-queue-test-secret',
    rateLimiter: new SlidingWindowRateLimiter(),
    now: () => {
      tick += 1000;
      return tick;
    },
  });

  const unlockRes = await app.request('http://localhost/api/auth/unlock', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ pin: '246810' }),
  });
  expect(unlockRes.status).toBe(200);
  const cookie = (unlockRes.headers.get('set-cookie') ?? '').split(';')[0] ?? '';

  return { app, db, cookie };
}

function makePlayers(count: number, opts?: { mixed?: boolean }) {
  return Array.from({ length: count }, (_, idx) => ({
    displayName: `Player ${idx + 1}`,
    gender: opts?.mixed ? ((idx % 2 === 0 ? 'M' : 'F') as 'M' | 'F') : ('M' as const),
    skillLevel: (idx % 5) + 1,
  }));
}

function matchPlayerIds(round: RoundDto): string[] {
  return round.matches.flatMap((m) => [...m.teamA, ...m.teamB]);
}

describe('Per-Court Queue Mode (ZAY-46)', () => {
  const openDbs: BetterSqliteAdapter[] = [];

  afterEach(() => {
    for (const db of openDbs.splice(0)) {
      db.close();
    }
  });

  it('validates perCourtQueue creation constraints, immutability, disjoint initial courts, and guards /rounds/generate', async () => {
    const { app, db, cookie } = await setupTestApp();
    openDbs.push(db);

    const postSession = (payload: Record<string, unknown>) =>
      app.request('/api/sessions', {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie },
        body: JSON.stringify(payload),
      });

    // Rejects courtCount < 2
    const badCourts = await postSession({
      title: 'Single Court Queue',
      format: 'doubles',
      scheduleMode: 'round_by_round',
      courtCount: 1,
      perCourtQueue: true,
      players: makePlayers(4),
    });
    expect(badCourts.status).toBe(400);
    expect((await badCourts.json()).error.code).toBe('VALIDATION_ERROR');

    // Rejects full_schedule
    const badFull = await postSession({
      title: 'Full Schedule Queue',
      format: 'doubles',
      scheduleMode: 'full_schedule',
      courtCount: 2,
      perCourtQueue: true,
      players: makePlayers(8),
    });
    expect(badFull.status).toBe(400);
    expect((await badFull.json()).error.code).toBe('VALIDATION_ERROR');

    // Rejects americano
    const badAmericano = await postSession({
      title: 'Americano Queue',
      format: 'doubles',
      scheduleMode: 'americano',
      courtCount: 2,
      perCourtQueue: true,
      players: makePlayers(8),
    });
    expect(badAmericano.status).toBe(400);
    expect((await badAmericano.json()).error.code).toBe('VALIDATION_ERROR');

    // Standard session (perCourtQueue defaults to false) keeps freeBench & courtSlots undefined
    const stdRes = await postSession({
      title: 'Standard Session',
      format: 'doubles',
      scheduleMode: 'round_by_round',
      courtCount: 2,
      players: makePlayers(8),
      generateFirstRound: true,
    });
    expect(stdRes.status).toBe(201);
    const stdSnap = (await stdRes.json()) as SessionSnapshotDto;
    expect(stdSnap.session.perCourtQueue).toBe(false);
    expect(stdSnap.freeBench).toBeUndefined();
    expect(stdSnap.courtSlots).toBeUndefined();

    // Standard session rejects POST /courts/1/next
    const stdNextRes = await app.request(`/api/sessions/${stdSnap.session.id}/courts/1/next`, {
      method: 'POST',
      headers: { cookie },
    });
    expect(stdNextRes.status).toBe(400);
    expect((await stdNextRes.json()).error.code).toBe('VALIDATION_ERROR');

    // Valid per-court queue session (round_by_round + courtCount >= 2)
    const createRes = await postSession({
      title: 'GOR Senayan Queue',
      format: 'doubles',
      scheduleMode: 'round_by_round',
      courtCount: 2,
      perCourtQueue: true,
      players: makePlayers(10),
    });
    expect(createRes.status).toBe(201);
    const snap = (await createRes.json()) as SessionSnapshotDto;

    expect(snap.session.perCourtQueue).toBe(true);
    expect(snap.rounds).toHaveLength(2);
    expect(snap.rounds[0].roundNumber).toBe(1);
    expect(snap.rounds[0].status).toBe('pending');
    expect(snap.rounds[0].matches).toHaveLength(1);
    expect(snap.rounds[0].matches[0].courtNumber).toBe(1);

    expect(snap.rounds[1].roundNumber).toBe(2);
    expect(snap.rounds[1].status).toBe('pending');
    expect(snap.rounds[1].matches).toHaveLength(1);
    expect(snap.rounds[1].matches[0].courtNumber).toBe(2);

    // Disjoint players across Court 1, Court 2, and initial freeBench
    const c1Ids = matchPlayerIds(snap.rounds[0]);
    const c2Ids = matchPlayerIds(snap.rounds[1]);
    expect(c1Ids).toHaveLength(4);
    expect(c2Ids).toHaveLength(4);
    expect(c1Ids.filter((id) => c2Ids.includes(id))).toEqual([]);
    expect(snap.freeBench).toHaveLength(2);
    expect(new Set([...c1Ids, ...c2Ids, ...(snap.freeBench ?? [])]).size).toBe(10);

    // POST /rounds/generate is rejected with 400 VALIDATION_ERROR
    const genRes = await app.request(`/api/sessions/${snap.session.id}/rounds/generate`, {
      method: 'POST',
      headers: { cookie },
    });
    expect(genRes.status).toBe(400);
    expect((await genRes.json()).error.code).toBe('VALIDATION_ERROR');

    // PATCH /api/sessions/:id rejects toggling perCourtQueue or dropping courtCount < 2
    const patchToggle = await app.request(`/api/sessions/${snap.session.id}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify({ perCourtQueue: false }),
    });
    expect(patchToggle.status).toBe(400);
    expect((await patchToggle.json()).error.code).toBe('VALIDATION_ERROR');

    const patchCourtCount = await app.request(`/api/sessions/${snap.session.id}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify({ courtCount: 1 }),
    });
    expect(patchCourtCount.status).toBe(400);
    expect((await patchCourtCount.json()).error.code).toBe('VALIDATION_ERROR');
  });

  it('runs independent court lifecycle with start lock, scoring, /courts/:c/next, and guards', async () => {
    const { app, db, cookie } = await setupTestApp();
    openDbs.push(db);

    const createRes = await app.request('/api/sessions', {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify({
        title: 'Independent Courts',
        format: 'doubles',
        scheduleMode: 'round_by_round',
        courtCount: 2,
        perCourtQueue: true,
        players: makePlayers(10),
      }),
    });
    expect(createRes.status).toBe(201);
    const snap = (await createRes.json()) as SessionSnapshotDto;
    const sessionId = snap.session.id;
    const round1 = snap.rounds[0]; // Court 1
    const round2 = snap.rounds[1]; // Court 2
    const court2Players = new Set(matchPlayerIds(round2));

    // Unauthenticated call to /courts/1/next returns 401
    const unauth = await app.request(`/api/sessions/${sessionId}/courts/1/next`, {
      method: 'POST',
    });
    expect(unauth.status).toBe(401);

    // Invalid courtNumber returns 400
    for (const badCourt of ['0', '3', 'abc', '1.5']) {
      const badRes = await app.request(`/api/sessions/${sessionId}/courts/${badCourt}/next`, {
        method: 'POST',
        headers: { cookie },
      });
      expect(badRes.status).toBe(400);
      expect((await badRes.json()).error.code).toBe('VALIDATION_ERROR');
    }

    // Calling /courts/2/next while Court 2 is pending returns 409
    const nextPending = await app.request(`/api/sessions/${sessionId}/courts/2/next`, {
      method: 'POST',
      headers: { cookie },
    });
    expect(nextPending.status).toBe(409);
    expect((await nextPending.json()).error.code).toBe('ROUND_ALREADY_STARTED');

    // Start Court 1 -> Court 1 becomes in_progress, Court 2 stays pending
    const startC1 = await app.request(`/api/sessions/${sessionId}/rounds/${round1.id}/start`, {
      method: 'POST',
      headers: { cookie },
    });
    expect(startC1.status).toBe(200);
    expect((await startC1.json()).round.status).toBe('in_progress');

    // Court 1 reshuffle & swap now return 409
    const reshuffleLocked = await app.request(
      `/api/sessions/${sessionId}/rounds/${round1.id}/reshuffle`,
      { method: 'POST', headers: { cookie } },
    );
    expect(reshuffleLocked.status).toBe(409);
    expect((await reshuffleLocked.json()).error.code).toBe('ROUND_ALREADY_STARTED');

    const swapLocked = await app.request(
      `/api/sessions/${sessionId}/rounds/${round1.id}/swap`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie },
        body: JSON.stringify({
          playerAId: round1.matches[0].teamA[0],
          playerBId: round1.matches[0].teamB[0],
        }),
      },
    );
    expect(swapLocked.status).toBe(409);
    expect((await swapLocked.json()).error.code).toBe('ROUND_ALREADY_STARTED');

    // Calling /courts/1/next while in_progress returns 409
    const nextInProgress = await app.request(`/api/sessions/${sessionId}/courts/1/next`, {
      method: 'POST',
      headers: { cookie },
    });
    expect(nextInProgress.status).toBe(409);
    expect((await nextInProgress.json()).error.code).toBe('ROUND_ALREADY_STARTED');

    // Score Court 1 -> completed; Court 2 remains pending
    const scoreC1 = await app.request(`/api/matches/${round1.matches[0].id}/score`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify({ teamAScore: 21, teamBScore: 15 }),
    });
    expect(scoreC1.status).toBe(200);
    expect((await scoreC1.json()).roundStatus).toBe('completed');

    // Start Court 2 so Court 2 is in_progress
    const startC2 = await app.request(`/api/sessions/${sessionId}/rounds/${round2.id}/start`, {
      method: 'POST',
      headers: { cookie },
    });
    expect(startC2.status).toBe(200);

    // Calling /courts/2/next while Court 2 is in_progress returns 409
    const nextC2Busy = await app.request(`/api/sessions/${sessionId}/courts/2/next`, {
      method: 'POST',
      headers: { cookie },
    });
    expect(nextC2Busy.status).toBe(409);
    expect((await nextC2Busy.json()).error.code).toBe('ROUND_ALREADY_STARTED');

    // Calling /courts/1/next succeeds with 201 and excludes all busy players on Court 2
    const nextC1 = await app.request(`/api/sessions/${sessionId}/courts/1/next`, {
      method: 'POST',
      headers: { cookie },
    });
    expect(nextC1.status).toBe(201);
    const nextBody = (await nextC1.json()) as { round: RoundDto; freeBench: string[] };
    expect(nextBody.round.roundNumber).toBe(3);
    expect(nextBody.round.status).toBe('pending');
    expect(nextBody.round.matches).toHaveLength(1);
    expect(nextBody.round.matches[0].courtNumber).toBe(1);

    const newC1Players = matchPlayerIds(nextBody.round);
    expect(newC1Players).toHaveLength(4);
    for (const id of newC1Players) {
      expect(court2Players.has(id)).toBe(false);
    }
    expect(nextBody.freeBench).toHaveLength(2);
    for (const id of nextBody.freeBench) {
      expect(court2Players.has(id)).toBe(false);
      expect(newC1Players).not.toContain(id);
    }
  });

  it('prioritizes waiting bench players and late joiners over players who just finished on the court', async () => {
    const { app, db, cookie } = await setupTestApp();
    openDbs.push(db);

    const createRes = await app.request('/api/sessions', {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify({
        title: 'Bench Priority Session',
        format: 'doubles',
        scheduleMode: 'round_by_round',
        courtCount: 2,
        perCourtQueue: true,
        players: makePlayers(10),
      }),
    });
    const snap = (await createRes.json()) as SessionSnapshotDto;
    const sessionId = snap.session.id;
    const initialBench = [...(snap.freeBench ?? [])];
    expect(initialBench).toHaveLength(2);

    // Start Court 2 and finish Court 1
    await app.request(`/api/sessions/${sessionId}/rounds/${snap.rounds[1].id}/start`, {
      method: 'POST',
      headers: { cookie },
    });
    await app.request(`/api/matches/${snap.rounds[0].matches[0].id}/score`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify({ teamAScore: 21, teamBScore: 18 }),
    });

    // Add a late joiner
    const lateRes = await app.request(`/api/sessions/${sessionId}/players`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify({ displayName: 'Late Joiner', gender: 'M', skillLevel: 3 }),
    });
    expect(lateRes.status).toBe(201);
    const lateJoinerId = (await lateRes.json()).player.id as string;

    // Generate next match on Court 1: all 2 waiting bench + 1 late joiner MUST play
    const nextRes = await app.request(`/api/sessions/${sessionId}/courts/1/next`, {
      method: 'POST',
      headers: { cookie },
    });
    expect(nextRes.status).toBe(201);
    const { round, freeBench } = (await nextRes.json()) as {
      round: RoundDto;
      freeBench: string[];
    };

    const selected = new Set(matchPlayerIds(round));
    for (const benchId of initialBench) {
      expect(selected.has(benchId)).toBe(true);
    }
    expect(selected.has(lateJoinerId)).toBe(true);
    expect(freeBench).toHaveLength(3); // 3 of the 4 just-finished players rest now
  });

  it('rotates partners in the 0-bench case (8 players, 2 doubles courts, Court 2 busy)', async () => {
    const { app, db, cookie } = await setupTestApp();
    openDbs.push(db);

    const createRes = await app.request('/api/sessions', {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify({
        title: 'Zero Bench Remix',
        format: 'doubles',
        scheduleMode: 'round_by_round',
        courtCount: 2,
        perCourtQueue: true,
        players: makePlayers(8),
      }),
    });
    const snap = (await createRes.json()) as SessionSnapshotDto;
    const sessionId = snap.session.id;
    const round1 = snap.rounds[0];
    const round2 = snap.rounds[1];
    const origMatch1 = round1.matches[0];
    const origC1Players = new Set(matchPlayerIds(round1));
    const origC2Players = new Set(matchPlayerIds(round2));
    const origPairs = new Set([
      pairKey(origMatch1.teamA[0], origMatch1.teamA[1]),
      pairKey(origMatch1.teamB[0], origMatch1.teamB[1]),
    ]);

    // Court 2 is playing; Court 1 finishes
    await app.request(`/api/sessions/${sessionId}/rounds/${round2.id}/start`, {
      method: 'POST',
      headers: { cookie },
    });
    await app.request(`/api/matches/${origMatch1.id}/score`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify({ teamAScore: 21, teamBScore: 19 }),
    });

    // Generate next match on Court 1 with 0 waiting bench -> reuses Court 1's 4 players with rotated partners
    const nextRes = await app.request(`/api/sessions/${sessionId}/courts/1/next`, {
      method: 'POST',
      headers: { cookie },
    });
    expect(nextRes.status).toBe(201);
    const { round, freeBench } = (await nextRes.json()) as {
      round: RoundDto;
      freeBench: string[];
    };
    expect(freeBench).toEqual([]);

    const newMatch = round.matches[0];
    const newPlayers = matchPlayerIds(round);
    expect(new Set(newPlayers)).toEqual(origC1Players);
    for (const id of newPlayers) {
      expect(origC2Players.has(id)).toBe(false);
    }

    const newPairA = pairKey(newMatch.teamA[0], newMatch.teamA[1]);
    const newPairB = pairKey(newMatch.teamB[0], newMatch.teamB[1]);
    expect(origPairs.has(newPairA)).toBe(false);
    expect(origPairs.has(newPairB)).toBe(false);
  });

  it('returns 400 INSUFFICIENT_PLAYERS when freePool < 4 (Doubles) or < 2 (Singles)', async () => {
    const { app, db, cookie } = await setupTestApp();
    openDbs.push(db);

    // Doubles: 8 players -> 4 busy on Court 2, 1 drops out -> 3 free (< 4)
    const doublesRes = await app.request('/api/sessions', {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify({
        title: 'Doubles Insufficient',
        format: 'doubles',
        scheduleMode: 'round_by_round',
        courtCount: 2,
        perCourtQueue: true,
        players: makePlayers(8),
      }),
    });
    const dSnap = (await doublesRes.json()) as SessionSnapshotDto;
    await app.request(`/api/matches/${dSnap.rounds[0].matches[0].id}/score`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify({ teamAScore: 21, teamBScore: 10 }),
    });
    await app.request(
      `/api/sessions/${dSnap.session.id}/players/${dSnap.rounds[0].matches[0].teamA[0]}`,
      {
        method: 'PATCH',
        headers: { 'content-type': 'application/json', cookie },
        body: JSON.stringify({ status: 'left' }),
      },
    );

    const dNext = await app.request(`/api/sessions/${dSnap.session.id}/courts/1/next`, {
      method: 'POST',
      headers: { cookie },
    });
    expect(dNext.status).toBe(400);
    const dErr = await dNext.json();
    expect(dErr.error.code).toBe('INSUFFICIENT_PLAYERS');
    expect(dErr.error.details).toEqual({ required: 4, active: 3 });

    // Singles: 4 players -> 2 busy on Court 2, 1 rests -> 1 free (< 2)
    const singlesRes = await app.request('/api/sessions', {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify({
        title: 'Singles Insufficient',
        format: 'singles',
        scheduleMode: 'round_by_round',
        courtCount: 2,
        perCourtQueue: true,
        players: makePlayers(4),
      }),
    });
    const sSnap = (await singlesRes.json()) as SessionSnapshotDto;
    await app.request(`/api/matches/${sSnap.rounds[0].matches[0].id}/score`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify({ teamAScore: 21, teamBScore: 14 }),
    });
    await app.request(
      `/api/sessions/${sSnap.session.id}/players/${sSnap.rounds[0].matches[0].teamA[0]}`,
      {
        method: 'PATCH',
        headers: { 'content-type': 'application/json', cookie },
        body: JSON.stringify({ status: 'resting' }),
      },
    );

    const sNext = await app.request(`/api/sessions/${sSnap.session.id}/courts/1/next`, {
      method: 'POST',
      headers: { cookie },
    });
    expect(sNext.status).toBe(400);
    const sErr = await sNext.json();
    expect(sErr.error.code).toBe('INSUFFICIENT_PLAYERS');
    expect(sErr.error.details).toEqual({ required: 2, active: 1 });
  });

  it('handles per-court reshuffle without stealing busy players and per-court swap (internal, freeBench + late joiner, and 409 busy rejection)', async () => {
    const { app, db, cookie } = await setupTestApp();
    openDbs.push(db);

    const createRes = await app.request('/api/sessions', {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify({
        title: 'Reshuffle & Swap Queue',
        format: 'doubles',
        scheduleMode: 'round_by_round',
        courtCount: 2,
        perCourtQueue: true,
        players: makePlayers(10),
      }),
    });
    const snap = (await createRes.json()) as SessionSnapshotDto;
    const sessionId = snap.session.id;
    const round1 = snap.rounds[0];
    const round2 = snap.rounds[1];
    const court2Ids = new Set(matchPlayerIds(round2));

    // Reshuffle pending Court 1 three times: never steals any player from Court 2
    let latestRound1 = round1;
    for (let i = 1; i <= 3; i += 1) {
      const res = await app.request(
        `/api/sessions/${sessionId}/rounds/${round1.id}/reshuffle`,
        { method: 'POST', headers: { cookie } },
      );
      expect(res.status).toBe(200);
      latestRound1 = (await res.json()).round as RoundDto;
      expect(latestRound1.reshuffleNonce).toBe(i);
      expect(latestRound1.matches).toHaveLength(1);
      expect(latestRound1.matches[0].courtNumber).toBe(1);
      for (const id of matchPlayerIds(latestRound1)) {
        expect(court2Ids.has(id)).toBe(false);
      }
    }

    // Court-internal swap on Court 1 succeeds
    const pA = latestRound1.matches[0].teamA[0];
    const pB = latestRound1.matches[0].teamB[0];
    const internalSwap = await app.request(
      `/api/sessions/${sessionId}/rounds/${round1.id}/swap`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie },
        body: JSON.stringify({ playerAId: pA, playerBId: pB }),
      },
    );
    expect(internalSwap.status).toBe(200);
    const afterInternal = (await internalSwap.json()).round as RoundDto;
    expect(afterInternal.matches[0].teamA).toContain(pB);
    expect(afterInternal.matches[0].teamB).toContain(pA);

    // Add a late joiner and swap them directly from live freeBench onto pending Court 1
    const lateRes = await app.request(`/api/sessions/${sessionId}/players`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify({ displayName: 'Swap Late Joiner', gender: 'F', skillLevel: 4 }),
    });
    expect(lateRes.status).toBe(201);
    const lateId = (await lateRes.json()).player.id as string;

    const outgoingId = afterInternal.matches[0].teamA[1];
    const benchSwap = await app.request(
      `/api/sessions/${sessionId}/rounds/${round1.id}/swap`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie },
        body: JSON.stringify({ playerAId: outgoingId, playerBId: lateId }),
      },
    );
    expect(benchSwap.status).toBe(200);
    const afterBench = (await benchSwap.json()).round as RoundDto;
    expect(afterBench.matches[0].teamA).toContain(lateId);
    expect(afterBench.bench).toContain(outgoingId);

    // Swapping with a player on busy Court 2 returns 409 ROUND_ALREADY_STARTED
    const busyCourt2Player = round2.matches[0].teamA[0];
    const busySwap = await app.request(
      `/api/sessions/${sessionId}/rounds/${round1.id}/swap`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie },
        body: JSON.stringify({ playerAId: lateId, playerBId: busyCourt2Player }),
      },
    );
    expect(busySwap.status).toBe(409);
    expect((await busySwap.json()).error.code).toBe('ROUND_ALREADY_STARTED');
  });

  it('derives accurate freeBench and courtSlots in SessionSnapshotDto including empty court slots unlocked by late joiners', async () => {
    const { app, db, cookie } = await setupTestApp();
    openDbs.push(db);

    // Start 2-court doubles session with only 5 players -> Court 1 gets Match #1, Court 2 is empty
    const createRes = await app.request('/api/sessions', {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify({
        title: 'Growing Session',
        format: 'doubles',
        scheduleMode: 'round_by_round',
        courtCount: 2,
        perCourtQueue: true,
        players: makePlayers(5),
      }),
    });
    expect(createRes.status).toBe(201);
    const snap1 = (await createRes.json()) as SessionSnapshotDto;
    const sessionId = snap1.session.id;

    expect(snap1.freeBench).toHaveLength(1);
    expect(snap1.courtSlots).toHaveLength(2);
    expect(snap1.courtSlots![0]).toMatchObject({
      courtNumber: 1,
      courtMatchNumber: 1,
      roundId: snap1.rounds[0].id,
      roundStatus: 'pending',
      canGenerateNext: false,
      freePlayerCount: 1,
    });
    expect(snap1.courtSlots![1]).toMatchObject({
      courtNumber: 2,
      courtMatchNumber: 0,
      roundId: null,
      roundStatus: null,
      match: null,
      warnings: [],
      canGenerateNext: false,
      freePlayerCount: 1,
    });

    // Add 3 late joiners -> freeBench becomes 4 -> Court 2 canGenerateNext becomes true!
    for (let i = 0; i < 3; i += 1) {
      const r = await app.request(`/api/sessions/${sessionId}/players`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie },
        body: JSON.stringify({ displayName: `Late ${i + 1}`, gender: 'M', skillLevel: 3 }),
      });
      expect(r.status).toBe(201);
    }

    const activeRes = await app.request('/api/sessions/active');
    expect(activeRes.status).toBe(200);
    const snap2 = (await activeRes.json()) as SessionSnapshotDto;
    expect(snap2.freeBench).toHaveLength(4);
    expect(snap2.courtSlots![0].canGenerateNext).toBe(false);
    expect(snap2.courtSlots![0].freePlayerCount).toBe(4);
    expect(snap2.courtSlots![1].canGenerateNext).toBe(true);
    expect(snap2.courtSlots![1].freePlayerCount).toBe(4);

    // Generate Court 2's first match via /courts/2/next
    const c2Next = await app.request(`/api/sessions/${sessionId}/courts/2/next`, {
      method: 'POST',
      headers: { cookie },
    });
    expect(c2Next.status).toBe(201);

    // Complete Court 1 -> Court 1 slot becomes completed with freePlayerCount = 4, canGenerateNext = true
    await app.request(`/api/matches/${snap1.rounds[0].matches[0].id}/score`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify({ teamAScore: 21, teamBScore: 17 }),
    });

    const getRes = await app.request(`/api/sessions/${sessionId}`);
    expect(getRes.status).toBe(200);
    const snap3 = (await getRes.json()) as SessionSnapshotDto;
    expect(snap3.freeBench).toHaveLength(4);
    expect(snap3.courtSlots![0]).toMatchObject({
      courtNumber: 1,
      courtMatchNumber: 1,
      roundStatus: 'completed',
      canGenerateNext: true,
      freePlayerCount: 4,
    });
    expect(snap3.courtSlots![1]).toMatchObject({
      courtNumber: 2,
      courtMatchNumber: 1,
      roundStatus: 'pending',
      canGenerateNext: false,
      freePlayerCount: 4,
    });

    // Generate Court 1's second match -> courtMatchNumber becomes 2
    await app.request(`/api/sessions/${sessionId}/courts/1/next`, {
      method: 'POST',
      headers: { cookie },
    });
    const snap4 = (await (await app.request(`/api/sessions/${sessionId}`)).json()) as SessionSnapshotDto;
    expect(snap4.freeBench).toEqual([]);
    expect(snap4.courtSlots![0]).toMatchObject({
      courtNumber: 1,
      courtMatchNumber: 2,
      roundStatus: 'pending',
      canGenerateNext: false,
      freePlayerCount: 0,
    });
  });

  it('chunks WHERE round_id IN (...) into <= 50 bind parameters in RoundsRepository.listRoundsForSession', async () => {
    const rawDb = new BetterSqliteAdapter(':memory:');
    openDbs.push(rawDb);
    await runMigrations(rawDb);

    let maxInParamCount = 0;
    let inQueryCount = 0;
    const spyingDb: DbAdapter = {
      async query<T = Record<string, unknown>>(sql: string, params?: SqlParam[]): Promise<T[]> {
        if (sql.includes('WHERE round_id IN (')) {
          inQueryCount += 1;
          const count = params?.length ?? 0;
          if (count > maxInParamCount) maxInParamCount = count;
        }
        return rawDb.query<T>(sql, params);
      },
      queryOne: (sql, params) => rawDb.queryOne(sql, params),
      execute: (sql, params) => rawDb.execute(sql, params),
      batch: (stmts: SqlStatement[]) => rawDb.batch(stmts),
    };

    const now = '2026-12-15T10:00:00.000Z';
    const sessionId = 'sess-chunk-test';
    const spIds = ['sp-1', 'sp-2', 'sp-3', 'sp-4', 'sp-5'];

    const seedStmts: SqlStatement[] = [
      {
        sql: `INSERT INTO sessions (
                id, club_id, title, status, format, gender_rule, schedule_mode,
                court_count, target_score, total_rounds,
                skill_balancing, avoid_repeats, fair_bench_rotation, per_court_queue,
                started_at, ended_at, created_at, updated_at
              ) VALUES (?, NULL, 'Chunk Test', 'active', 'doubles', 'any', 'round_by_round',
                        2, 21, NULL, 1, 1, 1, 1, ?, NULL, ?, ?)`,
        params: [sessionId, now, now, now],
      },
      ...spIds.map((spId) => ({
        sql: `INSERT INTO session_players (
                id, session_id, player_id, display_name, gender, skill_level,
                status, join_round, join_play_offset, created_at
              ) VALUES (?, ?, NULL, ?, 'M', 3, 'active', 1, 0, ?)`,
        params: [spId, sessionId, spId, now],
      })),
    ];

    const totalRounds = 65;
    for (let r = 1; r <= totalRounds; r += 1) {
      const roundId = `rnd-${String(r).padStart(3, '0')}`;
      const matchId = `m-${String(r).padStart(3, '0')}`;
      const courtNumber = (r % 2) + 1;
      seedStmts.push(
        {
          sql: `INSERT INTO rounds (id, session_id, round_number, status, reshuffle_nonce, warnings_json, created_at, updated_at)
                VALUES (?, ?, ?, 'completed', 0, '[]', ?, ?)`,
          params: [roundId, sessionId, r, now, now],
        },
        {
          sql: `INSERT INTO matches (
                  id, round_id, court_number, team_a_p1_id, team_a_p2_id, team_b_p1_id, team_b_p2_id,
                  team_a_score, team_b_score, status, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, 21, 15, 'completed', ?)`,
          params: [matchId, roundId, courtNumber, spIds[0], spIds[1], spIds[2], spIds[3], now],
        },
        {
          sql: `INSERT INTO round_benches (round_id, session_player_id) VALUES (?, ?)`,
          params: [roundId, spIds[4]],
        },
      );
    }

    await rawDb.batch(seedStmts);

    const roundsRepo = new RoundsRepository(spyingDb);
    const loaded = await roundsRepo.listRoundsForSession(sessionId);

    expect(loaded).toHaveLength(totalRounds);
    expect(loaded[0].roundNumber).toBe(1);
    expect(loaded[totalRounds - 1].roundNumber).toBe(totalRounds);
    for (const r of loaded) {
      expect(r.matches).toHaveLength(1);
      expect(r.bench).toEqual([spIds[4]]);
    }
    // 65 rounds => 2 chunks (50 + 15) x 2 tables (matches + round_benches) = 4 IN queries
    expect(inQueryCount).toBe(4);
    expect(maxInParamCount).toBeLessThanOrEqual(50);
  });

  it('exports per_court_queue in Backup v1 and restores legacy v1 backups without per_court_queue', async () => {
    const { app, db, cookie } = await setupTestApp();
    openDbs.push(db);

    // Create one perCourtQueue=true session and one perCourtQueue=false session
    const sQueueRes = await app.request('/api/sessions', {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify({
        title: 'Queue Backup Session',
        format: 'doubles',
        scheduleMode: 'round_by_round',
        courtCount: 2,
        perCourtQueue: true,
        players: makePlayers(8),
      }),
    });
    expect(sQueueRes.status).toBe(201);
    const sQueue = (await sQueueRes.json()) as SessionSnapshotDto;

    const sStdRes = await app.request('/api/sessions', {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify({
        title: 'Standard Backup Session',
        format: 'doubles',
        scheduleMode: 'round_by_round',
        courtCount: 2,
        perCourtQueue: false,
        players: makePlayers(8),
      }),
    });
    expect(sStdRes.status).toBe(201);
    const sStd = (await sStdRes.json()) as SessionSnapshotDto;

    const exportRes = await app.request('/api/backup/export', { headers: { cookie } });
    expect(exportRes.status).toBe(200);
    const exported = (await exportRes.json()) as BackupEnvelopeV1;

    const exportedQueue = exported.data.sessions.find((s) => s.id === sQueue.session.id);
    const exportedStd = exported.data.sessions.find((s) => s.id === sStd.session.id);
    expect(exportedQueue?.per_court_queue).toBe(1);
    expect(exportedStd?.per_court_queue).toBe(0);

    // Round-trip import into fresh DB preserves per_court_queue = 1 and 0
    const fresh1 = await setupTestApp();
    openDbs.push(fresh1.db);
    const importRes1 = await fresh1.app.request('/api/backup/import', {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: fresh1.cookie },
      body: JSON.stringify(exported),
    });
    expect(importRes1.status).toBe(200);

    const restoredQueue = (await (
      await fresh1.app.request(`/api/sessions/${sQueue.session.id}`)
    ).json()) as SessionSnapshotDto;
    const restoredStd = (await (
      await fresh1.app.request(`/api/sessions/${sStd.session.id}`)
    ).json()) as SessionSnapshotDto;
    expect(restoredQueue.session.perCourtQueue).toBe(true);
    expect(restoredQueue.courtSlots).toHaveLength(2);
    expect(restoredStd.session.perCourtQueue).toBe(false);
    expect(restoredStd.courtSlots).toBeUndefined();

    // Legacy v1 backup (per_court_queue omitted) restores cleanly with perCourtQueue: false
    const legacyBackup = structuredClone(exported) as unknown as {
      schemaVersion: 1;
      exportedAt: string;
      app: 'badminton-random-match';
      data: { sessions: Array<Record<string, unknown>> };
    };
    for (const s of legacyBackup.data.sessions) {
      delete s.per_court_queue;
    }

    const fresh2 = await setupTestApp();
    openDbs.push(fresh2.db);
    const importRes2 = await fresh2.app.request('/api/backup/import', {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: fresh2.cookie },
      body: JSON.stringify(legacyBackup),
    });
    expect(importRes2.status).toBe(200);

    const legacyRestored = (await (
      await fresh2.app.request(`/api/sessions/${sQueue.session.id}`)
    ).json()) as SessionSnapshotDto;
    expect(legacyRestored.session.perCourtQueue).toBe(false);
    expect(legacyRestored.courtSlots).toBeUndefined();
  });

  it('generateCourtMatch is deterministic and emits GENDER_FALLBACK when freePool cannot satisfy gender rule', () => {
    const players: MatchmakingPlayer[] = [
      { id: 'p1', gender: 'M', skillLevel: 4, status: 'active', joinRound: 1, joinPlayOffset: 0 },
      { id: 'p2', gender: 'M', skillLevel: 3, status: 'active', joinRound: 1, joinPlayOffset: 0 },
      { id: 'p3', gender: 'M', skillLevel: 3, status: 'active', joinRound: 1, joinPlayOffset: 0 },
      { id: 'p4', gender: 'F', skillLevel: 4, status: 'active', joinRound: 1, joinPlayOffset: 0 },
      { id: 'p5', gender: 'M', skillLevel: 3, status: 'active', joinRound: 1, joinPlayOffset: 0 },
      { id: 'p6', gender: 'F', skillLevel: 3, status: 'active', joinRound: 1, joinPlayOffset: 0 },
      { id: 'p7', gender: 'M', skillLevel: 3, status: 'active', joinRound: 1, joinPlayOffset: 0 },
      { id: 'p8', gender: 'F', skillLevel: 3, status: 'active', joinRound: 1, joinPlayOffset: 0 },
    ];

    const config: MatchmakingConfig = {
      format: 'doubles',
      genderRule: 'mixed',
      scheduleMode: 'round_by_round',
      courtCount: 2,
      skillBalancing: true,
      avoidRepeats: true,
      fairBenchRotation: true,
    };

    const allRounds = [
      {
        id: 'r2',
        roundNumber: 2,
        status: 'in_progress' as const,
        matches: [{ courtNumber: 2, teamA: ['p5', 'p6'], teamB: ['p7', 'p8'] }],
        bench: [],
      },
    ];

    // freePool is p1(M), p2(M), p3(M), p4(F) -> cannot satisfy strict M+F vs M+F
    const run1 = generateCourtMatch({
      sessionId: 'sess-det',
      targetCourtNumber: 1,
      nextRoundNumber: 3,
      reshuffleNonce: 0,
      players,
      config,
      allRounds,
    });
    const run2 = generateCourtMatch({
      sessionId: 'sess-det',
      targetCourtNumber: 1,
      nextRoundNumber: 3,
      reshuffleNonce: 0,
      players,
      config,
      allRounds,
    });

    expect(run1).toEqual(run2);
    expect(run1.matches).toHaveLength(1);
    expect(run1.matches[0].courtNumber).toBe(1);
    expect(run1.warnings).toEqual([
      {
        code: 'GENDER_FALLBACK',
        courtNumber: 1,
        messageKey: 'warnings.gender_fallback_mixed',
      },
    ]);
  });

  it('maintains anti-double-booking and fair games-played spread across 12+ staggered rotations on 2-court (10p) and 3-court (14p)', async () => {
    const { app, db, cookie } = await setupTestApp();
    openDbs.push(db);
    const authHeaders = { 'content-type': 'application/json', cookie };

    const assertNoDoubleBooking = (snap: SessionSnapshotDto) => {
      const seen = new Set<string>();
      for (const slot of snap.courtSlots ?? []) {
        if (!slot.match || slot.roundStatus === 'completed') continue;
        for (const id of [...slot.match.teamA, ...slot.match.teamB]) {
          expect(seen.has(id)).toBe(false);
          seen.add(id);
        }
      }
    };

    // A) 2-court, 10 players: 12 staggered rotations on Court 1 & Court 2
    const create2Res = await app.request('/api/sessions', {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        title: '10p 2-Court Stress',
        format: 'doubles',
        genderRule: 'any',
        scheduleMode: 'round_by_round',
        courtCount: 2,
        perCourtQueue: true,
        players: Array.from({ length: 10 }, (_, idx) => ({
          displayName: `P${idx + 1}`,
          gender: idx % 2 === 0 ? 'M' : 'F',
          skillLevel: 3,
        })),
      }),
    });
    expect(create2Res.status).toBe(201);
    let snap2 = (await create2Res.json()) as SessionSnapshotDto;
    const s2Id = snap2.session.id;
    assertNoDoubleBooking(snap2);

    // Keep Court 2 busy (in_progress) while Court 1 rotates 6 times, then alternate
    await app.request(`/api/sessions/${s2Id}/rounds/${snap2.courtSlots![1].roundId}/start`, {
      method: 'POST',
      headers: { cookie },
    });

    for (let step = 0; step < 12; step++) {
      const targetCourt = step < 2 ? 1 : (step % 2) + 1;
      snap2 = (await (await app.request(`/api/sessions/${s2Id}`)).json()) as SessionSnapshotDto;
      const slot = snap2.courtSlots!.find((s) => s.courtNumber === targetCourt)!;
      if (slot.roundStatus === 'pending' && slot.roundId) {
        await app.request(`/api/sessions/${s2Id}/rounds/${slot.roundId}/start`, {
          method: 'POST',
          headers: { cookie },
        });
      }
      if (slot.match) {
        await app.request(`/api/matches/${slot.match.id}/score`, {
          method: 'PATCH',
          headers: authHeaders,
          body: JSON.stringify({ teamAScore: 21, teamBScore: 15 }),
        });
      }
      const nextRes = await app.request(`/api/sessions/${s2Id}/courts/${targetCourt}/next`, {
        method: 'POST',
        headers: { cookie },
      });
      expect(nextRes.status).toBe(201);
      snap2 = (await (await app.request(`/api/sessions/${s2Id}`)).json()) as SessionSnapshotDto;
      assertNoDoubleBooking(snap2);
    }

    // Score remaining courts so we can check fairness spread across all 10 players
    for (const slot of snap2.courtSlots ?? []) {
      if (slot.match && slot.roundStatus !== 'completed') {
        await app.request(`/api/matches/${slot.match.id}/score`, {
          method: 'PATCH',
          headers: authHeaders,
          body: JSON.stringify({ teamAScore: 21, teamBScore: 18 }),
        });
      }
    }
    snap2 = (await (await app.request(`/api/sessions/${s2Id}`)).json()) as SessionSnapshotDto;
    const games = snap2.leaderboard.map((e) => e.gamesPlayed);
    expect(Math.max(...games) - Math.min(...games)).toBeLessThanOrEqual(2);

    // B) 3-court, 14 players: 12 staggered rotations across 3 courts
    const create3Res = await app.request('/api/sessions', {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        title: '14p 3-Court Stress',
        format: 'doubles',
        genderRule: 'any',
        scheduleMode: 'round_by_round',
        courtCount: 3,
        perCourtQueue: true,
        players: Array.from({ length: 14 }, (_, idx) => ({
          displayName: `T${idx + 1}`,
          gender: idx % 2 === 0 ? 'M' : 'F',
          skillLevel: 3,
        })),
      }),
    });
    expect(create3Res.status).toBe(201);
    let snap3 = (await create3Res.json()) as SessionSnapshotDto;
    const s3Id = snap3.session.id;
    assertNoDoubleBooking(snap3);

    // Start Court 2 and leave Court 3 pending while Court 1 advances, then rotate all 3
    await app.request(`/api/sessions/${s3Id}/rounds/${snap3.courtSlots![1].roundId}/start`, {
      method: 'POST',
      headers: { cookie },
    });

    for (let step = 0; step < 12; step++) {
      const targetCourt = step < 4 ? 1 : (step % 3) + 1;
      snap3 = (await (await app.request(`/api/sessions/${s3Id}`)).json()) as SessionSnapshotDto;
      const slot = snap3.courtSlots!.find((s) => s.courtNumber === targetCourt)!;
      if (slot.roundStatus === 'pending' && slot.roundId) {
        await app.request(`/api/sessions/${s3Id}/rounds/${slot.roundId}/start`, {
          method: 'POST',
          headers: { cookie },
        });
      }
      if (slot.match) {
        await app.request(`/api/matches/${slot.match.id}/score`, {
          method: 'PATCH',
          headers: authHeaders,
          body: JSON.stringify({ teamAScore: 21, teamBScore: 14 }),
        });
      }
      const nextRes = await app.request(`/api/sessions/${s3Id}/courts/${targetCourt}/next`, {
        method: 'POST',
        headers: { cookie },
      });
      expect(nextRes.status).toBe(201);
      snap3 = (await (await app.request(`/api/sessions/${s3Id}`)).json()) as SessionSnapshotDto;
      assertNoDoubleBooking(snap3);
    }
  });

  it('handles 0-bench fallback in Singles (4 players, 2 courts) while Court 2 stays in_progress', async () => {
    const { app, db, cookie } = await setupTestApp();
    openDbs.push(db);
    const authHeaders = { 'content-type': 'application/json', cookie };

    const createRes = await app.request('/api/sessions', {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        title: '4p Singles 0-Bench Queue',
        format: 'singles',
        genderRule: 'any',
        scheduleMode: 'round_by_round',
        courtCount: 2,
        perCourtQueue: true,
        players: [
          { displayName: 'A1', gender: 'M', skillLevel: 3 },
          { displayName: 'A2', gender: 'M', skillLevel: 3 },
          { displayName: 'B1', gender: 'F', skillLevel: 3 },
          { displayName: 'B2', gender: 'F', skillLevel: 3 },
        ],
      }),
    });
    expect(createRes.status).toBe(201);
    const snap = (await createRes.json()) as SessionSnapshotDto;
    const sessionId = snap.session.id;
    expect(snap.freeBench).toEqual([]);

    const c1Match = snap.courtSlots![0].match!;
    const c2SlotBefore = snap.courtSlots![1];
    await app.request(`/api/sessions/${sessionId}/rounds/${c2SlotBefore.roundId}/start`, {
      method: 'POST',
      headers: { cookie },
    });

    await app.request(`/api/matches/${c1Match.id}/score`, {
      method: 'PATCH',
      headers: authHeaders,
      body: JSON.stringify({ teamAScore: 21, teamBScore: 11 }),
    });

    const nextC1 = await app.request(`/api/sessions/${sessionId}/courts/1/next`, {
      method: 'POST',
      headers: { cookie },
    });
    expect(nextC1.status).toBe(201);
    const { round: newC1 } = (await nextC1.json()) as { round: RoundDto };
    expect(newC1.matches[0].teamA).toHaveLength(1);
    expect(newC1.matches[0].teamB).toHaveLength(1);

    const afterSnap = (await (await app.request(`/api/sessions/${sessionId}`)).json()) as SessionSnapshotDto;
    const c2After = afterSnap.courtSlots!.find((s) => s.courtNumber === 2)!;
    expect(c2After.roundId).toBe(c2SlotBefore.roundId);
    expect(c2After.roundStatus).toBe('in_progress');
  });

  it('integrates perCourtQueue with Session Leaderboard, All-Time Club Leaderboard, History, and Cost Splitter', async () => {
    const { app, db, cookie } = await setupTestApp();
    openDbs.push(db);
    const authHeaders = { 'content-type': 'application/json', cookie };

    const clubRes = await app.request('/api/clubs', {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ name: 'PB Queue Club' }),
    });
    const { club } = await clubRes.json();

    const rosterRes = await app.request(`/api/clubs/${club.id}/players`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify(
        Array.from({ length: 8 }, (_, idx) => ({
          name: `Member ${idx + 1}`,
          gender: idx % 2 === 0 ? 'M' : 'F',
          skillLevel: 3,
        })),
      ),
    });
    const { players: roster } = (await rosterRes.json()) as { players: Array<{ id: string }> };

    const createRes = await app.request('/api/sessions', {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        clubId: club.id,
        title: 'Club Queue Night',
        format: 'doubles',
        genderRule: 'any',
        scheduleMode: 'round_by_round',
        courtCount: 2,
        perCourtQueue: true,
        players: roster.map((p) => ({ playerId: p.id })),
      }),
    });
    expect(createRes.status).toBe(201);
    const snap = (await createRes.json()) as SessionSnapshotDto;
    const sessionId = snap.session.id;

    // Score both initial courts
    for (const slot of snap.courtSlots!) {
      await app.request(`/api/matches/${slot.match!.id}/score`, {
        method: 'PATCH',
        headers: authHeaders,
        body: JSON.stringify({ teamAScore: 21, teamBScore: 16 }),
      });
    }

    // Cost Splitter
    const expPut = await app.request(`/api/sessions/${sessionId}/expense`, {
      method: 'PUT',
      headers: authHeaders,
      body: JSON.stringify({
        currency: 'IDR',
        courtFee: 160000,
        shuttlecockMode: 'unit',
        shuttlecockQty: 0,
        shuttlecockUnitPrice: 0,
        extraFee: 0,
      }),
    });
    expect(expPut.status).toBe(200);
    const expJson = await expPut.json();
    expect(expJson.summary.payingCount).toBe(8);
    expect(expJson.summary.perPlayerShare).toBe(20000);

    // Complete session
    const endRes = await app.request(`/api/sessions/${sessionId}`, {
      method: 'PATCH',
      headers: authHeaders,
      body: JSON.stringify({ status: 'completed' }),
    });
    expect(endRes.status).toBe(200);

    // Session History list + detail
    const histListRes = await app.request('/api/sessions');
    expect(histListRes.status).toBe(200);
    const { sessions } = await histListRes.json();
    const listed = sessions.find((s: { id: string }) => s.id === sessionId);
    expect(listed.perCourtQueue).toBe(true);
    expect(listed.status).toBe('completed');

    const histDetailRes = await app.request(`/api/sessions/${sessionId}`);
    expect(histDetailRes.status).toBe(200);
    const detail = (await histDetailRes.json()) as SessionSnapshotDto;
    expect(detail.leaderboard.reduce((acc, e) => acc + e.gamesPlayed, 0)).toBe(8);

    // All-Time Club Leaderboard
    const clubLbRes = await app.request(`/api/stats/leaderboard?clubId=${club.id}`);
    expect(clubLbRes.status).toBe(200);
    const clubLb = await clubLbRes.json();
    expect(clubLb.leaderboard).toHaveLength(8);
    expect(clubLb.leaderboard.every((e: { games: number }) => e.games === 1)).toBe(true);
  });
});
