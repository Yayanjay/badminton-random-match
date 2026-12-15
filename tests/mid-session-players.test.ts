import { afterEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/server/app.js';
import { SlidingWindowRateLimiter } from '../src/server/auth/rate-limit.js';
import { runMigrations } from '../src/server/db/migrate.js';
import { BetterSqliteAdapter } from '../src/server/db/sqlite-adapter.js';
import type { RoundDto, SessionSnapshotDto } from '../src/shared/types.js';

async function setupTestApp() {
  const db = new BetterSqliteAdapter(':memory:');
  await runMigrations(db);
  let tick = 1_765_800_000_000;
  const app = createApp({
    db,
    hostPin: '246810',
    sessionSecret: 'mid-session-players-test-secret',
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

function roundCourtIds(round: RoundDto): string[] {
  return round.matches.flatMap((m) => [...m.teamA, ...m.teamB]);
}

describe('Mid-Session Late Joiner, Resting & Leaving Player Flows', () => {
  const openDbs: BetterSqliteAdapter[] = [];

  afterEach(async () => {
    while (openDbs.length > 0) {
      await openDbs.pop()?.close();
    }
  });

  it('handles late joiners (club roster + walk-in guest) in round_by_round, rebuilds pending round, and syncs expense participants', async () => {
    const { app, db, cookie } = await setupTestApp();
    openDbs.push(db);
    const authHeaders = { 'content-type': 'application/json', cookie };

    // Create club with 5 players; start session with first 4
    const clubRes = await app.request('/api/clubs', {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ name: 'PB Senayan' }),
    });
    const { club } = await clubRes.json();

    const rosterRes = await app.request(`/api/clubs/${club.id}/players`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify([
        { name: 'Adi', gender: 'M', skillLevel: 3 },
        { name: 'Budi', gender: 'M', skillLevel: 3 },
        { name: 'Citra', gender: 'F', skillLevel: 3 },
        { name: 'Dewi', gender: 'F', skillLevel: 3 },
        { name: 'Eko (Roster Late)', gender: 'M', skillLevel: 4 },
      ]),
    });
    expect(rosterRes.status).toBe(201);
    const { players: roster } = (await rosterRes.json()) as { players: Array<{ id: string }> };

    const createRes = await app.request('/api/sessions', {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        clubId: club.id,
        title: 'Mabar Malam',
        format: 'doubles',
        genderRule: 'any',
        scheduleMode: 'round_by_round',
        courtCount: 1,
        players: roster.slice(0, 4).map((p: { id: string }) => ({ playerId: p.id })),
      }),
    });
    expect(createRes.status).toBe(201);
    const snap = (await createRes.json()) as SessionSnapshotDto;
    const sessionId = snap.session.id;

    // Generate Round 1
    const r1Res = await app.request(`/api/sessions/${sessionId}/rounds/generate`, {
      method: 'POST',
      headers: authHeaders,
    });
    expect(r1Res.status).toBe(201);
    const r1 = (await r1Res.json()).round as RoundDto;

    // Create session expense before late joiner arrives
    const expPut = await app.request(`/api/sessions/${sessionId}/expense`, {
      method: 'PUT',
      headers: authHeaders,
      body: JSON.stringify({
        currency: 'IDR',
        courtFee: 100000,
        shuttlecockMode: 'unit',
        shuttlecockQty: 0,
        shuttlecockUnitPrice: 0,
        extraFee: 0,
      }),
    });
    expect(expPut.status).toBe(200);

    // Complete Round 1
    const r1MatchId = r1.matches[0].id;
    const scoreR1 = await app.request(`/api/matches/${r1MatchId}/score`, {
      method: 'PATCH',
      headers: authHeaders,
      body: JSON.stringify({ teamAScore: 21, teamBScore: 15 }),
    });
    expect(scoreR1.status).toBe(200);

    // Add late joiner from club roster before Round 2 is generated
    const lateRosterRes = await app.request(`/api/sessions/${sessionId}/players`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ playerId: roster[4].id }),
    });
    expect(lateRosterRes.status).toBe(201);
    const { player: lateRosterSp } = await lateRosterRes.json();
    expect(lateRosterSp.joinRound).toBe(2);
    expect(lateRosterSp.joinPlayOffset).toBe(1);

    // Generate Round 2 -> late roster player must enter Round 2 immediately
    const r2Res = await app.request(`/api/sessions/${sessionId}/rounds/generate`, {
      method: 'POST',
      headers: authHeaders,
    });
    expect(r2Res.status).toBe(201);
    const r2 = (await r2Res.json()).round as RoundDto;
    expect(roundCourtIds(r2)).toContain(lateRosterSp.id);

    // Walk-in guest arrives while Round 2 is still pending -> rebuild (reshuffle) Round 2 includes guest or bench
    const guestRes = await app.request(`/api/sessions/${sessionId}/players`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ displayName: 'Tamu Walk-in', gender: 'F', skillLevel: 3 }),
    });
    expect(guestRes.status).toBe(201);
    const { player: guestSp } = await guestRes.json();

    const rebuildRes = await app.request(`/api/sessions/${sessionId}/rounds/${r2.id}/reshuffle`, {
      method: 'POST',
      headers: authHeaders,
    });
    expect(rebuildRes.status).toBe(200);
    const rebuiltR2 = (await rebuildRes.json()).round as RoundDto;
    expect([...roundCourtIds(rebuiltR2), ...rebuiltR2.bench]).toContain(guestSp.id);

    // Both late joiners should be auto-enrolled as non-exempt expense participants
    const expGet = await app.request(`/api/sessions/${sessionId}/expense`);
    expect(expGet.status).toBe(200);
    const expJson = await expGet.json();
    expect(expJson.summary.payingCount).toBe(6);
    const participantIds = expJson.participants.map(
      (p: { sessionPlayerId: string }) => p.sessionPlayerId,
    );
    expect(participantIds).toContain(lateRosterSp.id);
    expect(participantIds).toContain(guestSp.id);
  });

  it('handles resting, leaving, returning to active, pending-round rebuild, and INSUFFICIENT_PLAYERS in round_by_round', async () => {
    const { app, db, cookie } = await setupTestApp();
    openDbs.push(db);
    const authHeaders = { 'content-type': 'application/json', cookie };

    const createRes = await app.request('/api/sessions', {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        title: 'Leave & Rest Flow',
        format: 'doubles',
        genderRule: 'any',
        scheduleMode: 'round_by_round',
        courtCount: 1,
        players: [
          { displayName: 'P1', gender: 'M', skillLevel: 3 },
          { displayName: 'P2', gender: 'M', skillLevel: 3 },
          { displayName: 'P3', gender: 'F', skillLevel: 3 },
          { displayName: 'P4', gender: 'F', skillLevel: 3 },
          { displayName: 'P5', gender: 'M', skillLevel: 3 },
        ],
      }),
    });
    expect(createRes.status).toBe(201);
    const snap = (await createRes.json()) as SessionSnapshotDto;
    const sessionId = snap.session.id;

    const r1Res = await app.request(`/api/sessions/${sessionId}/rounds/generate`, {
      method: 'POST',
      headers: authHeaders,
    });
    expect(r1Res.status).toBe(201);
    const r1 = (await r1Res.json()).round as RoundDto;

    // Complete Round 1
    await app.request(`/api/matches/${r1.matches[0].id}/score`, {
      method: 'PATCH',
      headers: authHeaders,
      body: JSON.stringify({ teamAScore: 21, teamBScore: 17 }),
    });

    // Mark one Round 1 player as 'resting' before Round 2
    const restingId = r1.matches[0].teamA[0];
    const restRes = await app.request(`/api/sessions/${sessionId}/players/${restingId}`, {
      method: 'PATCH',
      headers: authHeaders,
      body: JSON.stringify({ status: 'resting' }),
    });
    expect(restRes.status).toBe(200);
    expect((await restRes.json()).player.status).toBe('resting');

    // Generate Round 2 -> resting player must not be on court or bench
    const r2Res = await app.request(`/api/sessions/${sessionId}/rounds/generate`, {
      method: 'POST',
      headers: authHeaders,
    });
    expect(r2Res.status).toBe(201);
    const r2 = (await r2Res.json()).round as RoundDto;
    expect(roundCourtIds(r2)).not.toContain(restingId);
    expect(r2.bench).not.toContain(restingId);

    // While Round 2 is pending, mark one of Round 2's court players as 'left' and rebuild Round 2
    const leavingId = r2.matches[0].teamB[0];
    const leaveRes = await app.request(`/api/sessions/${sessionId}/players/${leavingId}`, {
      method: 'PATCH',
      headers: authHeaders,
      body: JSON.stringify({ status: 'left' }),
    });
    expect(leaveRes.status).toBe(200);
    expect((await leaveRes.json()).player.status).toBe('left');

    // Only 3 active players remain (< 4 for Doubles), so rebuilding Round 2 must fail cleanly with 400 INSUFFICIENT_PLAYERS
    const rebuildLow = await app.request(`/api/sessions/${sessionId}/rounds/${r2.id}/reshuffle`, {
      method: 'POST',
      headers: authHeaders,
    });
    expect(rebuildLow.status).toBe(400);
    expect((await rebuildLow.json()).error.code).toBe('INSUFFICIENT_PLAYERS');

    // Bring the resting player back to 'active' -> now 4 active players again
    const resumeRes = await app.request(`/api/sessions/${sessionId}/players/${restingId}`, {
      method: 'PATCH',
      headers: authHeaders,
      body: JSON.stringify({ status: 'active' }),
    });
    expect(resumeRes.status).toBe(200);
    expect((await resumeRes.json()).player.status).toBe('active');

    // Rebuild Round 2 now succeeds: returning player is in, leaving player is out, Round 1 history untouched
    const rebuildOk = await app.request(`/api/sessions/${sessionId}/rounds/${r2.id}/reshuffle`, {
      method: 'POST',
      headers: authHeaders,
    });
    expect(rebuildOk.status).toBe(200);
    const rebuiltR2 = (await rebuildOk.json()).round as RoundDto;
    expect(roundCourtIds(rebuiltR2)).toContain(restingId);
    expect(roundCourtIds(rebuiltR2)).not.toContain(leavingId);

    const latestSnap = (await (await app.request(`/api/sessions/${sessionId}`)).json()) as SessionSnapshotDto;
    // Round 1 completed match still preserves original players (including restingId)
    expect(roundCourtIds(latestSnap.rounds[0])).toContain(restingId);
    // Leaderboard still counts Round 1 stats for all players
    const lbEntry = latestSnap.leaderboard.find((e) => e.sessionPlayerId === restingId);
    expect(lbEntry?.gamesPlayed).toBe(1);
  });

  it('handles leaving an active court player safely in per_court_queue without corrupting in_progress match', async () => {
    const { app, db, cookie } = await setupTestApp();
    openDbs.push(db);
    const authHeaders = { 'content-type': 'application/json', cookie };

    const createRes = await app.request('/api/sessions', {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        title: 'Queue Leave Mid-Match',
        format: 'doubles',
        genderRule: 'any',
        scheduleMode: 'round_by_round',
        courtCount: 2,
        perCourtQueue: true,
        players: Array.from({ length: 10 }, (_, idx) => ({
          displayName: `Q${idx + 1}`,
          gender: idx % 2 === 0 ? 'M' : 'F',
          skillLevel: 3,
        })),
      }),
    });
    expect(createRes.status).toBe(201);
    const snap = (await createRes.json()) as SessionSnapshotDto;
    const sessionId = snap.session.id;

    // Start Court 2 so it is in_progress
    const court2Round = snap.rounds[1];
    await app.request(`/api/sessions/${sessionId}/rounds/${court2Round.id}/start`, {
      method: 'POST',
      headers: { cookie },
    });

    // Mark a bench player as 'left' -> immediately disappears from freeBench
    const benchId = snap.freeBench![0];
    await app.request(`/api/sessions/${sessionId}/players/${benchId}`, {
      method: 'PATCH',
      headers: authHeaders,
      body: JSON.stringify({ status: 'left' }),
    });

    // Also mark one player currently playing on Court 2 as 'left' (e.g. injured/leaving after this match)
    const court2Leaver = court2Round.matches[0].teamA[0];
    await app.request(`/api/sessions/${sessionId}/players/${court2Leaver}`, {
      method: 'PATCH',
      headers: authHeaders,
      body: JSON.stringify({ status: 'left' }),
    });

    const midSnap = (await (await app.request(`/api/sessions/${sessionId}`)).json()) as SessionSnapshotDto;
    expect(midSnap.freeBench).not.toContain(benchId);
    expect(midSnap.freeBench).not.toContain(court2Leaver);
    // Court 2 in_progress match remains intact so host can still finish & score it
    const c2Slot = midSnap.courtSlots!.find((s) => s.courtNumber === 2)!;
    const c2Round = midSnap.rounds.find((r) => r.id === c2Slot.roundId)!;
    expect(c2Round.status).toBe('in_progress');
    expect([...c2Round.matches[0].teamA, ...c2Round.matches[0].teamB]).toContain(
      court2Leaver,
    );

    // Score Court 2 and generate next match -> neither leaver is scheduled
    await app.request(`/api/matches/${court2Round.matches[0].id}/score`, {
      method: 'PATCH',
      headers: authHeaders,
      body: JSON.stringify({ teamAScore: 21, teamBScore: 19 }),
    });
    const c2Next = await app.request(`/api/sessions/${sessionId}/courts/2/next`, {
      method: 'POST',
      headers: { cookie },
    });
    expect(c2Next.status).toBe(201);
    const nextRound = (await c2Next.json()).round as RoundDto;
    expect(roundCourtIds(nextRound)).not.toContain(benchId);
    expect(roundCourtIds(nextRound)).not.toContain(court2Leaver);
  });

  it('keeps in_progress round untouched on late join, documents duplicate roster playerId API behavior, and enforces Singles <2 INSUFFICIENT_PLAYERS', async () => {
    const { app, db, cookie } = await setupTestApp();
    openDbs.push(db);
    const authHeaders = { 'content-type': 'application/json', cookie };

    const clubRes = await app.request('/api/clubs', {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ name: 'PB Singles & Late' }),
    });
    const { club } = await clubRes.json();

    const rosterRes = await app.request(`/api/clubs/${club.id}/players`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify([
        { name: 'S1', gender: 'M', skillLevel: 3 },
        { name: 'S2', gender: 'M', skillLevel: 3 },
        { name: 'S3 Late', gender: 'F', skillLevel: 3 },
      ]),
    });
    const { players: roster } = (await rosterRes.json()) as { players: Array<{ id: string }> };

    const createRes = await app.request('/api/sessions', {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        clubId: club.id,
        title: 'Singles Edge Check',
        format: 'singles',
        genderRule: 'any',
        scheduleMode: 'round_by_round',
        courtCount: 1,
        players: roster.slice(0, 2).map((p) => ({ playerId: p.id })),
      }),
    });
    expect(createRes.status).toBe(201);
    const snap = (await createRes.json()) as SessionSnapshotDto;
    const sessionId = snap.session.id;

    // Generate & start Round 1 (in_progress)
    const r1Res = await app.request(`/api/sessions/${sessionId}/rounds/generate`, {
      method: 'POST',
      headers: authHeaders,
    });
    const r1 = (await r1Res.json()).round as RoundDto;
    await app.request(`/api/sessions/${sessionId}/rounds/${r1.id}/start`, {
      method: 'POST',
      headers: { cookie },
    });

    // Late joiner arrives while Round 1 is in_progress
    const lateRes = await app.request(`/api/sessions/${sessionId}/players`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ playerId: roster[2].id }),
    });
    expect(lateRes.status).toBe(201);
    const { player: lateSp } = await lateRes.json();
    expect(lateSp.joinPlayOffset).toBe(1);

    // Round 1 remains untouched and locked
    const snapMid = (await (await app.request(`/api/sessions/${sessionId}`)).json()) as SessionSnapshotDto;
    expect(roundCourtIds(snapMid.rounds[0])).not.toContain(lateSp.id);
    expect(snapMid.rounds[0].status).toBe('in_progress');

    // Duplicate roster playerId via direct API: backend has no unique constraint on (session_id, player_id)
    const dupRes = await app.request(`/api/sessions/${sessionId}/players`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ playerId: roster[2].id }),
    });
    expect(dupRes.status).toBe(201);
    const { player: dupSp } = await dupRes.json();
    expect(dupSp.id).not.toBe(lateSp.id);

    // Score Round 1 and generate Round 2 -> late joiner enters Round 2
    await app.request(`/api/matches/${r1.matches[0].id}/score`, {
      method: 'PATCH',
      headers: authHeaders,
      body: JSON.stringify({ teamAScore: 21, teamBScore: 10 }),
    });
    const r2Res = await app.request(`/api/sessions/${sessionId}/rounds/generate`, {
      method: 'POST',
      headers: authHeaders,
    });
    expect(r2Res.status).toBe(201);
    const r2 = (await r2Res.json()).round as RoundDto;
    expect(roundCourtIds(r2)).toContain(lateSp.id);

    // Score Round 2, then mark 3 of 4 players as 'left' leaving < 2 active -> POST /rounds/generate returns 400 INSUFFICIENT_PLAYERS
    await app.request(`/api/matches/${r2.matches[0].id}/score`, {
      method: 'PATCH',
      headers: authHeaders,
      body: JSON.stringify({ teamAScore: 21, teamBScore: 12 }),
    });
    const snapAfterR2 = (await (await app.request(`/api/sessions/${sessionId}`)).json()) as SessionSnapshotDto;
    for (const sp of snapAfterR2.players.slice(0, 3)) {
      await app.request(`/api/sessions/${sessionId}/players/${sp.id}`, {
        method: 'PATCH',
        headers: authHeaders,
        body: JSON.stringify({ status: 'left' }),
      });
    }
    const r3Low = await app.request(`/api/sessions/${sessionId}/rounds/generate`, {
      method: 'POST',
      headers: authHeaders,
    });
    expect(r3Low.status).toBe(400);
    expect((await r3Low.json()).error.code).toBe('INSUFFICIENT_PLAYERS');
  });

  it('documents full_schedule pre-generated pending rounds keeping a left player until reshuffled', async () => {
    const { app, db, cookie } = await setupTestApp();
    openDbs.push(db);
    const authHeaders = { 'content-type': 'application/json', cookie };

    const createRes = await app.request('/api/sessions', {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        title: 'Full Schedule Leave Check',
        format: 'doubles',
        genderRule: 'any',
        scheduleMode: 'full_schedule',
        courtCount: 1,
        targetRounds: 3,
        players: [
          { displayName: 'F1', gender: 'M', skillLevel: 3 },
          { displayName: 'F2', gender: 'M', skillLevel: 3 },
          { displayName: 'F3', gender: 'F', skillLevel: 3 },
          { displayName: 'F4', gender: 'F', skillLevel: 3 },
          { displayName: 'F5', gender: 'M', skillLevel: 3 },
        ],
      }),
    });
    expect(createRes.status).toBe(201);
    const snap = (await createRes.json()) as SessionSnapshotDto;
    const sessionId = snap.session.id;
    expect(snap.rounds.length).toBeGreaterThanOrEqual(2);

    // Find a player who is scheduled in Round 2 (pending) and mark them 'left'
    const r2 = snap.rounds[1];
    const leavingId = r2.matches[0].teamA[0];
    const leaveRes = await app.request(`/api/sessions/${sessionId}/players/${leavingId}`, {
      method: 'PATCH',
      headers: authHeaders,
      body: JSON.stringify({ status: 'left' }),
    });
    expect(leaveRes.status).toBe(200);

    // Pre-generated Round 2 still contains leavingId until explicitly reshuffled
    const afterLeaveSnap = (await (await app.request(`/api/sessions/${sessionId}`)).json()) as SessionSnapshotDto;
    expect(roundCourtIds(afterLeaveSnap.rounds[1])).toContain(leavingId);

    // Reshuffling Round 2 removes leavingId cleanly
    const reshuffleR2 = await app.request(`/api/sessions/${sessionId}/rounds/${r2.id}/reshuffle`, {
      method: 'POST',
      headers: authHeaders,
    });
    expect(reshuffleR2.status).toBe(200);
    const rebuiltR2 = (await reshuffleR2.json()).round as RoundDto;
    expect(roundCourtIds(rebuiltR2)).not.toContain(leavingId);
  });
});
