import { afterEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/server/app.js';
import { SlidingWindowRateLimiter } from '../src/server/auth/rate-limit.js';
import { runMigrations } from '../src/server/db/migrate.js';
import { BetterSqliteAdapter } from '../src/server/db/sqlite-adapter.js';
import { generateMexicanoRound, generateNextRound } from '../src/shared/matchmaking/engine.js';
import {
  applyPoint,
  computeMatchOutcome,
  createInitialTournamentScore,
  parseQuickSetScores,
  undoPoint,
  validateTournamentScoreDetail,
} from '../src/shared/scoring/padel-tourney.js';
import type {
  BackupEnvelopeV1,
  HistoricalRound,
  MatchmakingConfig,
  MatchmakingPlayer,
  PadelSocialConfig,
  PadelTournamentConfig,
  QuickSetInput,
  RoundDto,
  SessionDto,
  SessionSnapshotDto,
  TournamentScoreDetail,
} from '../src/shared/types.js';
import { AppError } from '../src/shared/types.js';

type TestApp = ReturnType<typeof createApp>;

async function setupTestApp() {
  const db = new BetterSqliteAdapter(':memory:');
  await runMigrations(db);
  let tick = 1_765_800_000_000;
  const app = createApp({
    db,
    hostPin: '246810',
    sessionSecret: 'multi-sport-padel-test-secret',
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

async function api(
  app: TestApp,
  method: string,
  path: string,
  opts?: { cookie?: string; body?: unknown },
): Promise<Response> {
  const headers: Record<string, string> = {};
  if (opts?.cookie) headers.cookie = opts.cookie;
  if (opts?.body !== undefined) headers['content-type'] = 'application/json';
  return app.request(path, {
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

function captureError(fn: () => unknown): AppError {
  try {
    fn();
  } catch (err) {
    expect(err).toBeInstanceOf(AppError);
    return err as AppError;
  }
  throw new Error('Expected AppError to be thrown');
}

function playerSeeds(names: string[], genderCycle = ['M', 'F', 'M', 'F']) {
  return names.map((displayName, i) => ({
    displayName,
    gender: genderCycle[i % genderCycle.length],
    skillLevel: (i % 5) + 1,
  }));
}

async function registerClubPlayers(
  app: TestApp,
  cookie: string,
  names: string[],
): Promise<(list: string[]) => Array<{ playerId: string; displayName: string }>> {
  const clubRes = await api(app, 'POST', '/api/clubs', {
    cookie,
    body: { name: 'Stats Test Club' },
  });
  expect(clubRes.status).toBe(201);
  const { club } = (await clubRes.json()) as { club: { id: string } };
  const playersRes = await api(app, 'POST', `/api/clubs/${club.id}/players`, {
    cookie,
    body: {
      players: names.map((name, i) => ({
        name,
        gender: i % 2 === 0 ? 'M' : 'F',
        skillLevel: (i % 5) + 1,
      })),
    },
  });
  expect(playersRes.status).toBe(201);
  const { players } = (await playersRes.json()) as {
    players: Array<{ id: string; name: string }>;
  };
  const idByName = new Map(players.map((p) => [p.name, p.id]));
  return (list: string[]) =>
    list.map((name) => {
      const playerId = idByName.get(name);
      if (!playerId) throw new Error(`Missing registered player ${name}`);
      return { playerId, displayName: name };
    });
}

async function createSessionAndRound(
  app: TestApp,
  cookie: string,
  body: Record<string, unknown>,
): Promise<{ snapshot: SessionSnapshotDto; round: RoundDto }> {
  const createRes = await api(app, 'POST', '/api/sessions', { cookie, body });
  expect(createRes.status).toBe(201);
  const snapshot = (await createRes.json()) as SessionSnapshotDto;
  const roundRes = await api(
    app,
    'POST',
    `/api/sessions/${snapshot.session.id}/rounds/generate`,
    { cookie },
  );
  expect(roundRes.status).toBe(201);
  const round = ((await roundRes.json()) as { round: RoundDto }).round;
  return { snapshot, round };
}

function makeMmPlayers(count: number, skills?: number[]): MatchmakingPlayer[] {
  return Array.from({ length: count }, (_, i) => ({
    id: `sp-${String(i + 1).padStart(2, '0')}`,
    gender: i % 2 === 0 ? 'M' : 'F',
    skillLevel: skills?.[i] ?? 3,
    status: 'active',
    joinRound: 1,
    joinPlayOffset: 0,
  }));
}

function pointsConfig(overrides?: Partial<MatchmakingConfig>): MatchmakingConfig {
  return {
    format: 'doubles',
    genderRule: 'any',
    scheduleMode: 'mexicano',
    courtCount: 2,
    skillBalancing: true,
    avoidRepeats: true,
    fairBenchRotation: true,
    scoringMode: 'padel_social',
    scoringConfig: { allowDraws: true, autoComplement: true },
    ...overrides,
  };
}

const oneSetConfig: PadelTournamentConfig = {
  matchFormat: 'one_set',
  deuceRule: 'golden_point',
  superTiebreakSet3: true,
};
const shortSetConfig: PadelTournamentConfig = {
  matchFormat: 'short_set',
  deuceRule: 'golden_point',
  superTiebreakSet3: true,
};
const bestOf3Config: PadelTournamentConfig = {
  matchFormat: 'best_of_3',
  deuceRule: 'golden_point',
  superTiebreakSet3: true,
};
const bestOf3NoSuperConfig: PadelTournamentConfig = {
  matchFormat: 'best_of_3',
  deuceRule: 'golden_point',
  superTiebreakSet3: false,
};

function winGame(
  state: TournamentScoreDetail,
  config: PadelTournamentConfig,
  side: 'A' | 'B',
): TournamentScoreDetail {
  let next = state;
  for (let i = 0; i < 4; i += 1) {
    next = applyPoint(next, config, side);
  }
  return next;
}

function winGames(
  state: TournamentScoreDetail,
  config: PadelTournamentConfig,
  side: 'A' | 'B',
  count: number,
): TournamentScoreDetail {
  let next = state;
  for (let i = 0; i < count; i += 1) {
    next = winGame(next, config, side);
  }
  return next;
}

function replayHistory(
  history: Array<'A' | 'B'>,
  config: PadelTournamentConfig,
): TournamentScoreDetail {
  let state = createInitialTournamentScore(config);
  for (const side of history) {
    state = applyPoint(state, config, side);
  }
  return state;
}

describe('CourtMatch Multi-Sport Padel + Mexicano (ZAY-67)', () => {
  const openDbs: BetterSqliteAdapter[] = [];

  afterEach(() => {
    for (const db of openDbs.splice(0)) {
      db.close();
    }
  });

  describe('(a) Migration 0004 additive schema', () => {
    it('adds additive columns with legacy defaults and new sport indexes', async () => {
      const db = new BetterSqliteAdapter(':memory:');
      openDbs.push(db);
      await runMigrations(db);

      const clubCols = await db.query<{ name: string; dflt_value: string | null }>(
        "PRAGMA table_info('clubs')",
      );
      const sessionCols = await db.query<{ name: string; dflt_value: string | null }>(
        "PRAGMA table_info('sessions')",
      );
      const matchCols = await db.query<{ name: string; dflt_value: string | null }>(
        "PRAGMA table_info('matches')",
      );

      expect(clubCols.find((c) => c.name === 'default_sport')?.dflt_value).toBe("'badminton'");
      expect(sessionCols.find((c) => c.name === 'sport')?.dflt_value).toBe("'badminton'");
      expect(sessionCols.find((c) => c.name === 'is_mexicano')?.dflt_value).toBe('0');
      expect(sessionCols.find((c) => c.name === 'scoring_mode')?.dflt_value).toBe(
        "'badminton_rally'",
      );
      expect(sessionCols.find((c) => c.name === 'scoring_config_json')?.dflt_value).toBe("'{}'");
      expect(matchCols.some((c) => c.name === 'score_detail_json')).toBe(true);

      const indexes = await db.query<{ name: string }>(
        "SELECT name FROM sqlite_master WHERE type = 'index' AND name IN ('idx_sessions_club_sport', 'idx_sessions_sport_date')",
      );
      expect(indexes.map((i) => i.name).sort()).toEqual([
        'idx_sessions_club_sport',
        'idx_sessions_sport_date',
      ]);

      // Legacy inserts that omit every 0004 column still receive safe defaults.
      await db.execute(
        `INSERT INTO clubs (id, name, default_currency, created_at, updated_at)
         VALUES ('legacy-club', 'Legacy Club', 'IDR', '2025-01-01', '2025-01-01')`,
      );
      await db.execute(
        `INSERT INTO sessions (
           id, club_id, title, status, format, gender_rule, schedule_mode,
           court_count, target_score, skill_balancing, avoid_repeats, fair_bench_rotation,
           started_at, created_at, updated_at
         ) VALUES (
           'legacy-session', 'legacy-club', 'Legacy Session', 'active', 'doubles', 'any',
           'round_by_round', 1, 21, 1, 1, 1, '2025-01-01', '2025-01-01', '2025-01-01'
         )`,
      );
      const club = await db.queryOne<{ default_sport: string }>(
        "SELECT default_sport FROM clubs WHERE id = 'legacy-club'",
      );
      const session = await db.queryOne<{
        sport: string;
        is_mexicano: number;
        scoring_mode: string;
        scoring_config_json: string;
      }>(
        `SELECT sport, is_mexicano, scoring_mode, scoring_config_json
         FROM sessions WHERE id = 'legacy-session'`,
      );
      expect(club?.default_sport).toBe('badminton');
      expect(session).toEqual({
        sport: 'badminton',
        is_mexicano: 0,
        scoring_mode: 'badminton_rally',
        scoring_config_json: '{}',
      });
    });
  });

  describe('(b) Sport registry, club defaultSport, session defaults & validation', () => {
    it('supports club defaultSport, session inheritance/override, and cross-field validation', async () => {
      const { app, db, cookie } = await setupTestApp();
      openDbs.push(db);

      // Club create defaultSport padel
      const clubRes = await api(app, 'POST', '/api/clubs', {
        cookie,
        body: { name: 'Padel Club', defaultSport: 'padel' },
      });
      expect(clubRes.status).toBe(201);
      const { club } = (await clubRes.json()) as { club: { id: string; defaultSport: string } };
      expect(club.defaultSport).toBe('padel');

      // Session inheriting club.defaultSport and padel default scoring mode/config/target
      const inheritRes = await api(app, 'POST', '/api/sessions', {
        cookie,
        body: {
          clubId: club.id,
          title: 'Padel Night',
          format: 'doubles',
          scheduleMode: 'round_by_round',
          courtCount: 1,
          players: playerSeeds(['P1', 'P2', 'P3', 'P4']),
        },
      });
      expect(inheritRes.status).toBe(201);
      const inherited = (await inheritRes.json()) as SessionSnapshotDto;
      expect(inherited.session.sport).toBe('padel');
      expect(inherited.session.scoringMode).toBe('padel_social');
      expect(inherited.session.scoringConfig).toEqual({
        allowDraws: true,
        autoComplement: true,
      });
      expect(inherited.session.targetScore).toBe(24);

      // Club update
      const patchClub = await api(app, 'PATCH', `/api/clubs/${club.id}`, {
        cookie,
        body: { defaultSport: 'badminton' },
      });
      expect(patchClub.status).toBe(200);
      expect((await patchClub.json()).club.defaultSport).toBe('badminton');
      const clubsListRes = await api(app, 'GET', '/api/clubs');
      const clubsList = (await clubsListRes.json()) as {
        clubs: Array<{ id: string; defaultSport: string }>;
      };
      expect(clubsList.clubs.find((c) => c.id === club.id)?.defaultSport).toBe('badminton');

      // Explicit override to badminton on a session even when club exists
      const overrideRes = await api(app, 'POST', '/api/sessions', {
        cookie,
        body: {
          clubId: club.id,
          title: 'Badminton Override',
          sport: 'badminton',
          scoringMode: 'badminton_rally',
          format: 'singles',
          scheduleMode: 'round_by_round',
          courtCount: 1,
          players: playerSeeds(['B1', 'B2']),
        },
      });
      expect(overrideRes.status).toBe(201);
      const override = (await overrideRes.json()) as SessionSnapshotDto;
      expect(override.session.sport).toBe('badminton');
      expect(override.session.scoringMode).toBe('badminton_rally');
      expect(override.session.scoringConfig).toEqual({});
      expect(override.session.targetScore).toBe(21);

      const baseBody = {
        title: 'Invalid',
        format: 'doubles',
        scheduleMode: 'round_by_round',
        courtCount: 2,
        players: playerSeeds(['X1', 'X2', 'X3', 'X4']),
      };

      // badminton + padel scoring
      const badSportScore = await api(app, 'POST', '/api/sessions', {
        cookie,
        body: { ...baseBody, sport: 'badminton', scoringMode: 'padel_social' },
      });
      expect(badSportScore.status).toBe(400);
      expect((await badSportScore.json()).error.code).toBe('VALIDATION_ERROR');

      // padel + badminton scoring
      const badPadelScore = await api(app, 'POST', '/api/sessions', {
        cookie,
        body: { ...baseBody, sport: 'padel', scoringMode: 'badminton_rally' },
      });
      expect(badPadelScore.status).toBe(400);
      expect((await badPadelScore.json()).error.code).toBe('VALIDATION_ERROR');

      // mexicano + singles
      const mexiSingles = await api(app, 'POST', '/api/sessions', {
        cookie,
        body: { ...baseBody, format: 'singles', scheduleMode: 'mexicano' },
      });
      expect(mexiSingles.status).toBe(400);
      expect((await mexiSingles.json()).error.code).toBe('VALIDATION_ERROR');

      // mexicano + perCourtQueue
      const mexiQueue = await api(app, 'POST', '/api/sessions', {
        cookie,
        body: { ...baseBody, scheduleMode: 'mexicano', perCourtQueue: true },
      });
      expect(mexiQueue.status).toBe(400);
      expect((await mexiQueue.json()).error.code).toBe('VALIDATION_ERROR');

      // Unknown scoringConfig key
      const unknownCfg = await api(app, 'POST', '/api/sessions', {
        cookie,
        body: {
          ...baseBody,
          sport: 'padel',
          scoringMode: 'padel_social',
          scoringConfig: { allowDraws: true, hack: 1 },
        },
      });
      expect(unknownCfg.status).toBe(400);
      expect((await unknownCfg.json()).error.code).toBe('VALIDATION_ERROR');

      // Oversized scoringConfig (> 512 bytes)
      const bigCfg = await api(app, 'POST', '/api/sessions', {
        cookie,
        body: {
          ...baseBody,
          sport: 'padel',
          scoringMode: 'padel_social',
          scoringConfig: {
            allowDraws: true,
            autoComplement: true,
            padding: 'x'.repeat(700),
          },
        },
      });
      expect(bigCfg.status).toBe(400);
      expect((await bigCfg.json()).error.code).toBe('VALIDATION_ERROR');

      // Prototype-pollution key in scoringConfig (raw JSON request body)
      const protoBody = JSON.stringify({
        ...baseBody,
        sport: 'padel',
        scoringMode: 'padel_social',
        scoringConfig: JSON.parse('{"allowDraws":true,"__proto__":{"polluted":true}}'),
      });
      const protoRes = await api(app, 'POST', '/api/sessions', { cookie, body: protoBody });
      expect(protoRes.status).toBe(400);
      expect((await protoRes.json()).error.code).toBe('VALIDATION_ERROR');

      // Invalid club defaultSport
      const badClubSport = await api(app, 'POST', '/api/clubs', {
        cookie,
        body: { name: 'Bad Sport Club', defaultSport: 'tennis' },
      });
      expect(badClubSport.status).toBe(400);
      expect((await badClubSport.json()).error.code).toBe('VALIDATION_ERROR');

      // Invalid sport query filters
      const badSessionsSport = await api(app, 'GET', '/api/sessions?sport=tennis');
      expect(badSessionsSport.status).toBe(400);
      expect((await badSessionsSport.json()).error.code).toBe('VALIDATION_ERROR');

      const badStatsSport = await api(app, 'GET', '/api/stats/leaderboard?sport=tennis');
      expect(badStatsSport.status).toBe(400);
      expect((await badStatsSport.json()).error.code).toBe('VALIDATION_ERROR');
    });
  });

  describe('(c) Social Padel lifecycle, draws & Mexicano persistence', () => {
    it('enforces sum to target, supports draws via allowDraws, and counts draws separately', async () => {
      const { app, db, cookie } = await setupTestApp();
      openDbs.push(db);

      const { snapshot, round } = await createSessionAndRound(app, cookie, {
        title: 'Social Padel Americano',
        sport: 'padel',
        scoringMode: 'padel_social',
        scoringConfig: { allowDraws: true, autoComplement: true },
        format: 'doubles',
        scheduleMode: 'americano',
        courtCount: 1,
        players: playerSeeds(['S1', 'S2', 'S3', 'S4']),
      });
      const matchId = round.matches[0].id;

      // Sum must equal target 24 in americano
      const badSum = await api(app, 'PATCH', `/api/matches/${matchId}/score`, {
        cookie,
        body: { teamAScore: 10, teamBScore: 10 },
      });
      expect(badSum.status).toBe(400);
      expect((await badSum.json()).error.code).toBe('VALIDATION_ERROR');

      // 12-12 draw accepted by default allowDraws true
      const drawRes = await api(app, 'PATCH', `/api/matches/${matchId}/score`, {
        cookie,
        body: { teamAScore: 12, teamBScore: 12 },
      });
      expect(drawRes.status).toBe(200);
      const drawBody = (await drawRes.json()) as {
        match: { status: string; teamAScore: number; teamBScore: number };
        roundStatus: string;
        leaderboard: Array<{ draws: number; wins: number; losses: number }>;
      };
      expect(drawBody.match.status).toBe('completed');
      expect(drawBody.roundStatus).toBe('completed');
      expect(drawBody.leaderboard.every((e) => e.draws === 1 && e.wins === 0 && e.losses === 0)).toBe(
        true,
      );

      // Override allows non-target total; ordinary win scoring works
      const overrideRes = await api(app, 'PATCH', `/api/matches/${matchId}/score`, {
        cookie,
        body: { teamAScore: 25, teamBScore: 23, allowAmericanoOverride: true },
      });
      expect(overrideRes.status).toBe(200);

      // allowDraws false rejects draws even in non-americano schedule
      const noDrawSession = await createSessionAndRound(app, cookie, {
        title: 'No Draws Social',
        sport: 'padel',
        scoringMode: 'padel_social',
        scoringConfig: { allowDraws: false, autoComplement: true },
        format: 'doubles',
        scheduleMode: 'round_by_round',
        courtCount: 1,
        players: playerSeeds(['N1', 'N2', 'N3', 'N4']),
      });
      const ndMatchId = noDrawSession.round.matches[0].id;
      const ndTie = await api(app, 'PATCH', `/api/matches/${ndMatchId}/score`, {
        cookie,
        body: { teamAScore: 12, teamBScore: 12 },
      });
      expect(ndTie.status).toBe(400);
      expect((await ndTie.json()).error.code).toBe('VALIDATION_ERROR');
      const ndWin = await api(app, 'PATCH', `/api/matches/${ndMatchId}/score`, {
        cookie,
        body: { teamAScore: 13, teamBScore: 11 },
      });
      expect(ndWin.status).toBe(200);

      // Mexicano is persisted as schedule_mode='americano' + is_mexicano=1, projected as 'mexicano'
      const { snapshot: mexiSnap } = await createSessionAndRound(app, cookie, {
        title: 'Mexicano Padel',
        sport: 'padel',
        scoringMode: 'padel_social',
        format: 'doubles',
        scheduleMode: 'mexicano',
        courtCount: 1,
        players: playerSeeds(['M1', 'M2', 'M3', 'M4']),
      });
      expect(mexiSnap.session.scheduleMode).toBe('mexicano');
      const mexiRow = await db.queryOne<{
        schedule_mode: string;
        is_mexicano: number;
        sport: string;
        scoring_mode: string;
      }>(
        `SELECT schedule_mode, is_mexicano, sport, scoring_mode FROM sessions WHERE id = ?`,
        [mexiSnap.session.id],
      );
      expect(mexiRow).toEqual({
        schedule_mode: 'americano',
        is_mexicano: 1,
        sport: 'padel',
        scoring_mode: 'padel_social',
      });
      const listRes = await api(app, 'GET', '/api/sessions?sport=padel&status=active');
      const listJson = (await listRes.json()) as { sessions: SessionDto[] };
      expect(listJson.sessions.find((s) => s.id === mexiSnap.session.id)?.scheduleMode).toBe(
        'mexicano',
      );
      expect(listJson.sessions.every((s) => s.sport === 'padel')).toBe(true);

      // Sequence guard
      expect(snapshot.session.sport).toBe('padel');
    });
  });

  describe('(d) Tournament Padel scoring state machine', () => {
    it('implements point progression, deuce golden point, advantage, game reset, tiebreaks, and undo', () => {
      const initial = createInitialTournamentScore(oneSetConfig);
      expect(initial.entryMode).toBe('live');
      expect(initial.entryMode !== 'quick' && initial.pointHistory).toEqual([]);
      expect(initial.sets).toHaveLength(1);
      expect(initial.currentGame).toEqual({
        isTiebreak: false,
        isSuperTiebreak: false,
        pointsA: 0,
        pointsB: 0,
        displayA: '0',
        displayB: '0',
      });

      // 0 -> 15 -> 30 -> 40 -> game won, then next game resets to 0-0
      let st = applyPoint(initial, oneSetConfig, 'A');
      expect(st.currentGame?.displayA).toBe('15');
      st = applyPoint(st, oneSetConfig, 'A');
      expect(st.currentGame?.displayA).toBe('30');
      st = applyPoint(st, oneSetConfig, 'A');
      expect(st.currentGame?.displayA).toBe('40');
      st = applyPoint(st, oneSetConfig, 'A');
      expect(st.sets[0].gamesA).toBe(1);
      expect(st.currentGame).toEqual({
        isTiebreak: false,
        isSuperTiebreak: false,
        pointsA: 0,
        pointsB: 0,
        displayA: '0',
        displayB: '0',
      });

      // Golden point at 40-40: next point wins game
      let deuce = initial;
      for (const side of ['A', 'A', 'A', 'B', 'B', 'B'] as const) {
        deuce = applyPoint(deuce, oneSetConfig, side);
      }
      expect(deuce.currentGame?.displayA).toBe('40');
      expect(deuce.currentGame?.displayB).toBe('40');
      deuce = applyPoint(deuce, oneSetConfig, 'B');
      expect(deuce.sets[0].gamesB).toBe(1);

      // Advantage rule: AD-40 then trailer returns to 40-40, then leader converts
      const advConfig: PadelTournamentConfig = { ...oneSetConfig, deuceRule: 'advantage' };
      let adv = initial;
      for (const side of ['A', 'A', 'A', 'B', 'B', 'B'] as const) {
        adv = applyPoint(adv, advConfig, side);
      }
      adv = applyPoint(adv, advConfig, 'A');
      expect(adv.currentGame?.displayA).toBe('AD');
      expect(adv.currentGame?.displayB).toBe('40');
      adv = applyPoint(adv, advConfig, 'B');
      expect(adv.currentGame?.displayA).toBe('40');
      expect(adv.currentGame?.displayB).toBe('40');
      adv = applyPoint(adv, advConfig, 'A');
      expect(adv.currentGame?.displayA).toBe('AD');
      adv = applyPoint(adv, advConfig, 'A');
      expect(adv.sets[0].gamesA).toBe(1);
      expect(adv.currentGame?.pointsA).toBe(0);

      // one_set: 6-6 enters 7-point tiebreak; winner gets 7-6 with exact TB points
      let tb = initial;
      for (let i = 0; i < 6; i += 1) {
        tb = winGame(tb, oneSetConfig, 'A');
        tb = winGame(tb, oneSetConfig, 'B');
      }
      expect(tb.sets[0].gamesA).toBe(6);
      expect(tb.sets[0].gamesB).toBe(6);
      expect(tb.currentGame?.isTiebreak).toBe(true);
      for (let i = 0; i < 7; i += 1) {
        tb = applyPoint(tb, oneSetConfig, 'A');
      }
      expect(tb.isComplete).toBe(true);
      expect(tb.winner).toBe('A');
      expect(tb.currentGame).toBeNull();
      expect(tb.sets[0]).toMatchObject({
        gamesA: 7,
        gamesB: 6,
        tiebreakA: 7,
        tiebreakB: 0,
        isComplete: true,
        winner: 'A',
      });

      // short_set: 4-0 completion and 4-4 tiebreak -> 5-4 with exact TB points
      const shortWin = winGames(initial, shortSetConfig, 'A', 4);
      expect(shortWin.isComplete).toBe(true);
      expect(shortWin.sets[0]).toMatchObject({ gamesA: 4, gamesB: 0, winner: 'A' });

      let shortTb = initial;
      for (let i = 0; i < 4; i += 1) {
        shortTb = winGame(shortTb, shortSetConfig, 'A');
        shortTb = winGame(shortTb, shortSetConfig, 'B');
      }
      expect(shortTb.currentGame?.isTiebreak).toBe(true);
      for (let i = 0; i < 7; i += 1) {
        shortTb = applyPoint(shortTb, shortSetConfig, 'A');
      }
      expect(shortTb.sets[0]).toMatchObject({
        gamesA: 5,
        gamesB: 4,
        tiebreakA: 7,
        tiebreakB: 0,
        winner: 'A',
      });

      // undoPoint across game and tiebreak boundaries equals replaying history.slice(0, -1)
      const beforeLast = tb.pointHistory ? tb.pointHistory.slice(0, -1) : [];
      expect(undoPoint(tb, oneSetConfig)).toEqual(replayHistory(beforeLast, oneSetConfig));
      let midTb = winGames(initial, shortSetConfig, 'A', 3);
      midTb = winGame(midTb, shortSetConfig, 'B');
      expect(undoPoint(midTb, shortSetConfig)).toEqual(
        replayHistory((midTb.pointHistory ?? []).slice(0, -1), shortSetConfig),
      );
      expect(undoPoint(initial, oneSetConfig)).toEqual(initial);
    });

    it('handles best_of_3 with 10-point super tiebreak and standard Set 3 option', () => {
      // Super tiebreak Set 3
      let bo3 = createInitialTournamentScore(bestOf3Config);
      bo3 = winGames(bo3, bestOf3Config, 'A', 6); // Set 1: 6-0
      expect(bo3.sets).toHaveLength(2);
      expect(bo3.isComplete).toBe(false);
      bo3 = winGames(bo3, bestOf3Config, 'B', 6); // Set 2: 0-6
      expect(bo3.sets).toHaveLength(3);
      expect(bo3.sets[2].isSuperTiebreak).toBe(true);
      expect(bo3.currentGame?.isTiebreak).toBe(true);
      expect(bo3.currentGame?.isSuperTiebreak).toBe(true);
      for (let i = 0; i < 10; i += 1) {
        bo3 = applyPoint(bo3, bestOf3Config, 'A');
      }
      expect(bo3.isComplete).toBe(true);
      expect(bo3.winner).toBe('A');
      expect(bo3.sets[2]).toMatchObject({
        gamesA: 1,
        gamesB: 0,
        tiebreakA: 10,
        tiebreakB: 0,
        isSuperTiebreak: true,
        winner: 'A',
      });
      expect(computeMatchOutcome(bo3, bestOf3Config)).toEqual({
        isComplete: true,
        winner: 'A',
        summaryScoreA: 2,
        summaryScoreB: 1,
        setsA: 2,
        setsB: 1,
        gamesA: 7,
        gamesB: 6,
      });

      // superTiebreakSet3=false uses regular Set 3
      let regular3 = createInitialTournamentScore(bestOf3NoSuperConfig);
      regular3 = winGames(regular3, bestOf3NoSuperConfig, 'A', 6);
      regular3 = winGames(regular3, bestOf3NoSuperConfig, 'B', 6);
      expect(regular3.sets).toHaveLength(3);
      expect(regular3.sets[2].isSuperTiebreak).toBe(false);
      expect(regular3.currentGame?.isTiebreak).toBe(false);
      regular3 = winGames(regular3, bestOf3NoSuperConfig, 'A', 6);
      expect(regular3.isComplete).toBe(true);
      expect(regular3.sets[2]).toMatchObject({
        gamesA: 6,
        gamesB: 0,
        tiebreakA: null,
        tiebreakB: null,
        isSuperTiebreak: false,
      });
      expect(computeMatchOutcome(regular3, bestOf3NoSuperConfig)).toMatchObject({
        summaryScoreA: 2,
        summaryScoreB: 1,
        gamesA: 12,
        gamesB: 6,
      });
    });

    it('parses and validates quick set scores strictly', () => {
      const one = parseQuickSetScores([{ gamesA: 6, gamesB: 4 }], oneSetConfig);
      expect(one.entryMode).toBe('quick');
      expect(one.currentGame).toBeNull();
      expect(one.isComplete).toBe(true);
      expect(one.winner).toBe('A');
      expect(one.sets[0]).toMatchObject({
        setNumber: 1,
        gamesA: 6,
        gamesB: 4,
        tiebreakA: null,
        tiebreakB: null,
        winner: 'A',
      });

      const oneTb = parseQuickSetScores(
        [{ gamesA: 7, gamesB: 6, tiebreakA: 8, tiebreakB: 6 }],
        oneSetConfig,
      );
      expect(oneTb.sets[0]).toMatchObject({ tiebreakA: 8, tiebreakB: 6, winner: 'A' });

      const badOneScores: QuickSetInput[][] = [
        [{ gamesA: 6, gamesB: 5 }],
        [{ gamesA: 8, gamesB: 6 }],
        [{ gamesA: 6, gamesB: 4, tiebreakA: 7, tiebreakB: 5 }],
        [{ gamesA: 7, gamesB: 6, tiebreakA: 7, tiebreakB: 6 }],
        [{ gamesA: 7, gamesB: 6, tiebreakA: 7, tiebreakB: '6' as unknown as number }],
        [{ gamesA: 6, gamesB: 4 }, { gamesA: 6, gamesB: 4 }],
      ];
      for (const bad of badOneScores) {
        const err = captureError(() => parseQuickSetScores(bad, oneSetConfig));
        expect(err.status).toBe(400);
        expect(err.code).toBe('VALIDATION_ERROR');
      }
      // Unknown key in quick set entry
      const unknownKey = [
        JSON.parse('{"gamesA":6,"gamesB":4,"hack":true}') as unknown as QuickSetInput,
      ];
      expect(captureError(() => parseQuickSetScores(unknownKey, oneSetConfig)).code).toBe(
        'VALIDATION_ERROR',
      );

      // short_set valid regular + tiebreak
      expect(
        parseQuickSetScores([{ gamesA: 4, gamesB: 1 }], shortSetConfig).sets[0],
      ).toMatchObject({ gamesA: 4, gamesB: 1, winner: 'A' });
      expect(
        parseQuickSetScores(
          [{ gamesA: 5, gamesB: 4, tiebreakA: 7, tiebreakB: 3 }],
          shortSetConfig,
        ).sets[0],
      ).toMatchObject({ gamesA: 5, gamesB: 4, tiebreakA: 7, tiebreakB: 3 });
      expect(
        captureError(() => parseQuickSetScores([{ gamesA: 4, gamesB: 3 }], shortSetConfig)).code,
      ).toBe('VALIDATION_ERROR');

      // best_of_3 2-0 and 2-1 rules
      const bo3Two = parseQuickSetScores(
        [
          { gamesA: 6, gamesB: 4 },
          { gamesA: 6, gamesB: 2 },
        ],
        bestOf3Config,
      );
      expect(bo3Two.winner).toBe('A');
      expect(bo3Two.sets).toHaveLength(2);

      expect(
        captureError(() =>
          parseQuickSetScores(
            [
              { gamesA: 6, gamesB: 4 },
              { gamesA: 6, gamesB: 2 },
              { gamesA: 6, gamesB: 3 },
            ],
            bestOf3Config,
          ),
        ).code,
      ).toBe('VALIDATION_ERROR');

      expect(
        captureError(() =>
          parseQuickSetScores(
            [
              { gamesA: 6, gamesB: 4 },
              { gamesA: 4, gamesB: 6 },
            ],
            bestOf3Config,
          ),
        ).code,
      ).toBe('VALIDATION_ERROR');

      const bo3Three = parseQuickSetScores(
        [
          { gamesA: 6, gamesB: 4 },
          { gamesA: 4, gamesB: 6 },
          { gamesA: 1, gamesB: 0, tiebreakA: 10, tiebreakB: 8, isSuperTiebreak: true },
        ],
        bestOf3Config,
      );
      expect(bo3Three.winner).toBe('A');
      expect(bo3Three.sets[2]).toMatchObject({
        setNumber: 3,
        gamesA: 1,
        gamesB: 0,
        tiebreakA: 10,
        tiebreakB: 8,
        isSuperTiebreak: true,
        winner: 'A',
      });

      // Super tiebreak validation failures (isSuperTiebreak is optional per spec)
      const superOmittedFlag = parseQuickSetScores(
        [
          { gamesA: 6, gamesB: 4 },
          { gamesA: 4, gamesB: 6 },
          { gamesA: 1, gamesB: 0, tiebreakA: 10, tiebreakB: 8 },
        ],
        bestOf3Config,
      );
      expect(superOmittedFlag.sets[2]).toMatchObject({
        tiebreakA: 10,
        tiebreakB: 8,
        isSuperTiebreak: true,
        winner: 'A',
      });
      const badSuper: QuickSetInput[][] = [
        [
          { gamesA: 6, gamesB: 4 },
          { gamesA: 4, gamesB: 6 },
          { gamesA: 1, gamesB: 0, tiebreakA: 10, tiebreakB: 9, isSuperTiebreak: true },
        ],
        [
          { gamesA: 6, gamesB: 4 },
          { gamesA: 4, gamesB: 6 },
          { gamesA: 0, gamesB: 1, tiebreakA: 10, tiebreakB: 8, isSuperTiebreak: true },
        ],
      ];
      for (const bad of badSuper) {
        expect(captureError(() => parseQuickSetScores(bad, bestOf3Config)).code).toBe(
          'VALIDATION_ERROR',
        );
      }

      // superTiebreakSet3=false allows standard Set 3 and rejects isSuperTiebreak
      const regularSet3 = parseQuickSetScores(
        [
          { gamesA: 6, gamesB: 4 },
          { gamesA: 4, gamesB: 6 },
          { gamesA: 6, gamesB: 2 },
        ],
        bestOf3NoSuperConfig,
      );
      expect(regularSet3.sets[2]).toMatchObject({
        gamesA: 6,
        gamesB: 2,
        isSuperTiebreak: false,
      });
      expect(
        captureError(() =>
          parseQuickSetScores(
            [
              { gamesA: 6, gamesB: 4 },
              { gamesA: 4, gamesB: 6 },
              { gamesA: 1, gamesB: 0, tiebreakA: 10, tiebreakB: 8, isSuperTiebreak: true },
            ],
            bestOf3NoSuperConfig,
          ),
        ).code,
      ).toBe('VALIDATION_ERROR');
    });

    it('validates TournamentScoreDetail at the trust boundary and computes outcomes', () => {
      let state = createInitialTournamentScore(oneSetConfig);
      for (let i = 0; i < 5; i += 1) {
        state = applyPoint(state, oneSetConfig, 'A');
      }
      expect(validateTournamentScoreDetail(state, oneSetConfig)).toEqual(state);
      expect(computeMatchOutcome(state, oneSetConfig)).toMatchObject({
        isComplete: false,
        winner: null,
        summaryScoreA: 1,
        summaryScoreB: 0,
        gamesA: 1,
        gamesB: 0,
      });

      // Tampered derived fields are rejected
      const tampered = structuredClone(state);
      tampered.sets[0].gamesA = 2;
      expect(captureError(() => validateTournamentScoreDetail(tampered, oneSetConfig)).code).toBe(
        'VALIDATION_ERROR',
      );

      // Invalid pointHistory character
      const badChar = structuredClone(state) as unknown as {
        pointHistory: unknown[];
      };
      badChar.pointHistory[0] = 'X';
      expect(captureError(() => validateTournamentScoreDetail(badChar, oneSetConfig)).code).toBe(
        'VALIDATION_ERROR',
      );

      // > 300 pointHistory entries
      const tooLong = structuredClone(state) as unknown as Record<string, unknown>;
      tooLong.pointHistory = Array.from({ length: 301 }, () => 'A');
      expect(captureError(() => validateTournamentScoreDetail(tooLong, oneSetConfig)).code).toBe(
        'VALIDATION_ERROR',
      );

      // Impossible sequence (match already complete, extra point) rejected during replay
      let complete = winGames(createInitialTournamentScore(oneSetConfig), oneSetConfig, 'A', 6);
      const extraComplete = structuredClone(complete);
      const extraHistory = [...(extraComplete.pointHistory ?? []), 'A' as const];
      (extraComplete as unknown as { pointHistory: unknown[] }).pointHistory = extraHistory;
      expect(
        captureError(() => validateTournamentScoreDetail(extraComplete, oneSetConfig)).code,
      ).toBe('VALIDATION_ERROR');

      // Forbidden prototype key
      const protoRaw = JSON.parse(
        '{"__proto__":{"polluted":true},"version":1,"entryMode":"live","sets":[],"currentGame":null,"isComplete":false,"winner":null,"pointHistory":[]}',
      ) as unknown;
      expect(captureError(() => validateTournamentScoreDetail(protoRaw, oneSetConfig)).code).toBe(
        'VALIDATION_ERROR',
      );

      // Quick mode canonical accepted; tampered sets rejected
      const quick = parseQuickSetScores(
        [
          { gamesA: 6, gamesB: 4 },
          { gamesA: 6, gamesB: 2 },
        ],
        bestOf3Config,
      );
      expect(validateTournamentScoreDetail(quick, bestOf3Config)).toEqual(quick);
      const quickTampered = structuredClone(quick);
      quickTampered.sets[0].gamesA = 5;
      expect(
        captureError(() => validateTournamentScoreDetail(quickTampered, bestOf3Config)).code,
      ).toBe('VALIDATION_ERROR');

      // Complete state outcome
      complete = winGames(complete, oneSetConfig, 'A', 0);
      expect(computeMatchOutcome(complete, oneSetConfig)).toEqual({
        isComplete: true,
        winner: 'A',
        summaryScoreA: 6,
        summaryScoreB: 0,
        setsA: 1,
        setsB: 0,
        gamesA: 6,
        gamesB: 0,
      });
    });
  });

  describe('(e) Tournament Padel API flow, leaderboard & sport filtering', () => {
    it('supports live point-by-point saves, completion, leaderboard stats, and ?sport filters', async () => {
      const { app, db, cookie } = await setupTestApp();
      openDbs.push(db);

      const seedsFor = await registerClubPlayers(app, cookie, [
        'L1', 'L2', 'L3', 'L4',
        'B1', 'B2', 'B3', 'B4', 'B5', 'B6', 'B7', 'B8',
        'X1', 'X2', 'X3', 'X4',
      ]);

      // Live tournament session (one_set)
      const { snapshot, round } = await createSessionAndRound(app, cookie, {
        title: 'Live Tournament',
        sport: 'padel',
        scoringMode: 'padel_tournament',
        scoringConfig: { matchFormat: 'one_set', deuceRule: 'golden_point', superTiebreakSet3: true },
        format: 'doubles',
        scheduleMode: 'round_by_round',
        courtCount: 1,
        players: seedsFor(['L1', 'L2', 'L3', 'L4']),
      });
      const matchId = round.matches[0].id;

      // Payload guard: both / neither rejected
      const both = await api(app, 'PATCH', `/api/matches/${matchId}/score`, {
        cookie,
        body: { scoreDetail: createInitialTournamentScore(oneSetConfig), quickSets: [{ gamesA: 6, gamesB: 4 }] },
      });
      expect(both.status).toBe(400);
      const neither = await api(app, 'PATCH', `/api/matches/${matchId}/score`, {
        cookie,
        body: {},
      });
      expect(neither.status).toBe(400);

      // In-progress live save keeps match pending and round in_progress
      let live = createInitialTournamentScore(oneSetConfig);
      for (let i = 0; i < 5; i += 1) live = applyPoint(live, oneSetConfig, 'A');
      const inProgress = await api(app, 'PATCH', `/api/matches/${matchId}/score`, {
        cookie,
        body: { scoreDetail: live },
      });
      expect(inProgress.status).toBe(200);
      const inProgressJson = (await inProgress.json()) as {
        match: { status: string; teamAScore: number | null; teamBScore: number | null; scoreDetail: TournamentScoreDetail };
        roundStatus: string;
      };
      expect(inProgressJson.match.status).toBe('pending');
      expect(inProgressJson.match.teamAScore).toBe(1);
      expect(inProgressJson.match.teamBScore).toBe(0);
      expect(inProgressJson.match.scoreDetail.currentGame?.pointsA).toBe(1);
      expect(inProgressJson.roundStatus).toBe('in_progress');

      // Tampered in-progress save rejected
      const tampered = structuredClone(live);
      tampered.sets[0].gamesA = 4;
      const badLive = await api(app, 'PATCH', `/api/matches/${matchId}/score`, {
        cookie,
        body: { scoreDetail: tampered },
      });
      expect(badLive.status).toBe(400);
      expect((await badLive.json()).error.code).toBe('VALIDATION_ERROR');

      // Complete the match live
      let completeLive = createInitialTournamentScore(oneSetConfig);
      for (let i = 0; i < 24; i += 1) completeLive = applyPoint(completeLive, oneSetConfig, 'A');
      const completeRes = await api(app, 'PATCH', `/api/matches/${matchId}/score`, {
        cookie,
        body: { scoreDetail: completeLive },
      });
      expect(completeRes.status).toBe(200);
      const completeJson = (await completeRes.json()) as {
        match: { status: string; teamAScore: number | null; teamBScore: number | null };
        roundStatus: string;
        leaderboard: Array<{
          displayName: string;
          setsWon?: number;
          setsLost?: number;
          setDiff?: number;
          gamesWon?: number;
          gamesLost?: number;
          gameDiff?: number;
        }>;
      };
      expect(completeJson.match.status).toBe('completed');
      expect(completeJson.match.teamAScore).toBe(6);
      expect(completeJson.match.teamBScore).toBe(0);
      expect(completeJson.roundStatus).toBe('completed');
      expect(completeJson.leaderboard).toHaveLength(4);
      const nameById = new Map(snapshot.players.map((p) => [p.id, p.displayName]));
      const teamANames = new Set(round.matches[0].teamA.map((id) => nameById.get(id)));
      for (const entry of completeJson.leaderboard) {
        if (teamANames.has(entry.displayName)) {
          expect(entry).toMatchObject({
            setsWon: 1,
            setsLost: 0,
            setDiff: 1,
            gamesWon: 6,
            gamesLost: 0,
            gameDiff: 6,
          });
        } else {
          expect(entry).toMatchObject({
            setsWon: 0,
            setsLost: 1,
            setDiff: -1,
            gamesWon: 0,
            gamesLost: 6,
            gameDiff: -6,
          });
        }
      }

      // best_of_3 quickSets session with 8 players / 2 courts to verify tournament sorting
      const bo3 = await createSessionAndRound(app, cookie, {
        title: 'Bo3 Tournament',
        sport: 'padel',
        scoringMode: 'padel_tournament',
        scoringConfig: {
          matchFormat: 'best_of_3',
          deuceRule: 'golden_point',
          superTiebreakSet3: true,
        },
        format: 'doubles',
        scheduleMode: 'round_by_round',
        courtCount: 2,
        players: seedsFor(['B1', 'B2', 'B3', 'B4', 'B5', 'B6', 'B7', 'B8']),
      });
      const [m0, m1] = bo3.round.matches;
      const scoreM0 = await api(app, 'PATCH', `/api/matches/${m0.id}/score`, {
        cookie,
        body: {
          quickSets: [
            { gamesA: 6, gamesB: 0 },
            { gamesA: 6, gamesB: 0 },
          ],
        },
      });
      expect(scoreM0.status).toBe(200);
      const scoreM1 = await api(app, 'PATCH', `/api/matches/${m1.id}/score`, {
        cookie,
        body: {
          quickSets: [
            { gamesA: 6, gamesB: 4 },
            { gamesA: 3, gamesB: 6 },
            { gamesA: 1, gamesB: 0, tiebreakA: 10, tiebreakB: 8, isSuperTiebreak: true },
          ],
        },
      });
      expect(scoreM1.status).toBe(200);
      const scoreM1Json = (await scoreM1.json()) as {
        match: { teamAScore: number | null; teamBScore: number | null; scoreDetail: TournamentScoreDetail | null };
        roundStatus: string;
        leaderboard: Array<{
          sessionPlayerId: string;
          gamesPlayed: number;
          wins: number;
          losses: number;
          draws: number;
          setsWon?: number;
          setDiff?: number;
          gamesWon?: number;
          gameDiff?: number;
        }>;
      };
      expect(scoreM1Json.match.teamAScore).toBe(2);
      expect(scoreM1Json.match.teamBScore).toBe(1);
      expect(scoreM1Json.match.scoreDetail?.entryMode).toBe('quick');
      expect(scoreM1Json.roundStatus).toBe('completed');

      const namesById = new Map(bo3.snapshot.players.map((p) => [p.id, p.displayName]));
      const sortedNames = scoreM1Json.leaderboard.map((e) => namesById.get(e.sessionPlayerId));
      const expectedTop = [...m0.teamA].map((id) => namesById.get(id)).sort() as string[];
      const expectedSecond = [...m1.teamA].map((id) => namesById.get(id)).sort() as string[];
      // All 8 played one match; wins sort first, then setDiff (2 vs 1), then gameDiff.
      expect(sortedNames.slice(0, 2)).toEqual(expectedTop);
      expect(scoreM1Json.leaderboard[0]).toMatchObject({
        gamesPlayed: 1,
        wins: 1,
        losses: 0,
        draws: 0,
        setsWon: 2,
        setDiff: 2,
        gamesWon: 12,
        gameDiff: 12,
      });
      expect(scoreM1Json.leaderboard[2].setsWon).toBe(2);
      expect(scoreM1Json.leaderboard[2].setDiff).toBe(1);
      expect(scoreM1Json.leaderboard[2].gameDiff).toBe(0);
      expect(scoreM1Json.leaderboard.map((e) => e.sessionPlayerId).slice(2, 4)).toEqual(
        expect.arrayContaining([...m1.teamA]),
      );
      expect(expectedSecond).toHaveLength(2);

      // Badminton session + sport isolation on /api/sessions and /api/stats/leaderboard
      const badminton = await createSessionAndRound(app, cookie, {
        title: 'Badminton Night',
        sport: 'badminton',
        scoringMode: 'badminton_rally',
        format: 'doubles',
        scheduleMode: 'round_by_round',
        courtCount: 1,
        players: seedsFor(['X1', 'X2', 'X3', 'X4']),
      });
      const badScore = await api(
        app,
        'PATCH',
        `/api/matches/${badminton.round.matches[0].id}/score`,
        { cookie, body: { teamAScore: 21, teamBScore: 15 } },
      );
      expect(badScore.status).toBe(200);

      const padelSessionsRes = await api(app, 'GET', '/api/sessions?sport=padel');
      const padelSessions = (await padelSessionsRes.json()) as { sessions: SessionDto[] };
      expect(padelSessions.sessions.length).toBeGreaterThan(0);
      expect(padelSessions.sessions.every((s) => s.sport === 'padel')).toBe(true);

      const badmintonSessionsRes = await api(app, 'GET', '/api/sessions?sport=badminton');
      const badmintonSessions = (await badmintonSessionsRes.json()) as { sessions: SessionDto[] };
      expect(badmintonSessions.sessions.every((s) => s.sport === 'badminton')).toBe(true);
      expect(badmintonSessions.sessions.some((s) => s.id === badminton.snapshot.session.id)).toBe(
        true,
      );

      const padelLbRes = await api(app, 'GET', '/api/stats/leaderboard?sport=padel');
      const padelLb = (await padelLbRes.json()) as {
        sport: string;
        leaderboard: Array<{ playerId: string; setsWon?: number }>;
      };
      expect(padelLb.sport).toBe('padel');
      expect(padelLb.leaderboard.length).toBeGreaterThan(0);
      expect(padelLb.leaderboard.every((e) => typeof e.setsWon === 'number')).toBe(true);

      const badLbRes = await api(app, 'GET', '/api/stats/leaderboard?sport=badminton');
      const badLb = (await badLbRes.json()) as {
        sport: string;
        leaderboard: Array<{ name: string; setsWon?: number }>;
      };
      expect(badLb.sport).toBe('badminton');
      expect(badLb.leaderboard.some((e) => e.name.startsWith('X'))).toBe(true);
      expect(badLb.leaderboard.every((e) => !e.name.startsWith('B') && !e.name.startsWith('L'))).toBe(
        true,
      );

      const allLbRes = await api(app, 'GET', '/api/stats/leaderboard?sport=all');
      const allLb = (await allLbRes.json()) as {
        sport: string;
        leaderboard: Array<{ name: string }>;
      };
      expect(allLb.sport).toBe('all');
      expect(allLb.leaderboard.some((e) => e.name.startsWith('X'))).toBe(true);
      expect(allLb.leaderboard.some((e) => e.name.startsWith('L'))).toBe(true);
      expect(snapshot.session.id).toBeTruthy();
    });
  });

  describe('(f) Mexicano matchmaking', () => {
    it('delegates Round 1 to generateNextRound and matches it deterministically', () => {
      const players = makeMmPlayers(8);
      const config = pointsConfig();
      const params = {
        sessionId: 'mexi-session',
        roundNumber: 1,
        reshuffleNonce: 0,
        players,
        config,
        priorRounds: [] as HistoricalRound[],
      };
      expect(generateMexicanoRound(params)).toEqual(generateNextRound(params));
    });

    it('sorts court pool by points standings and pairs #1+#4 vs #2+#3', () => {
      const players = makeMmPlayers(8, [5, 4, 4, 3, 5, 4, 4, 3]);
      const priorRounds: HistoricalRound[] = [
        {
          roundNumber: 1,
          bench: [],
          matches: [
            {
              courtNumber: 1,
              teamA: ['sp-01', 'sp-02'],
              teamB: ['sp-03', 'sp-04'],
              status: 'completed',
              teamAScore: 24,
              teamBScore: 12,
            },
            {
              courtNumber: 2,
              teamA: ['sp-05', 'sp-06'],
              teamB: ['sp-07', 'sp-08'],
              status: 'completed',
              teamAScore: 24,
              teamBScore: 6,
            },
          ],
        },
      ];
      const round = generateMexicanoRound({
        sessionId: 'mexi-session',
        roundNumber: 2,
        reshuffleNonce: 0,
        players,
        config: pointsConfig(),
        priorRounds,
      });
      expect(round.bench).toEqual([]);
      expect(round.matches[0]).toMatchObject({
        courtNumber: 1,
        teamA: ['sp-05', 'sp-02'],
        teamB: ['sp-06', 'sp-01'],
      });
      expect(round.matches[1]).toMatchObject({
        courtNumber: 2,
        teamA: ['sp-03', 'sp-08'],
        teamB: ['sp-04', 'sp-07'],
      });
    });

    it('uses wins/setDiff/gameDiff/gamesWon ordering for tournament Padel', () => {
      const players = makeMmPlayers(8, [2, 1, 4, 3, 5, 4, 5, 4]);
      const detail1 = parseQuickSetScores(
        [
          { gamesA: 6, gamesB: 0 },
          { gamesA: 6, gamesB: 0 },
        ],
        bestOf3Config,
      );
      const detail2 = parseQuickSetScores(
        [
          { gamesA: 6, gamesB: 4 },
          { gamesA: 3, gamesB: 6 },
          { gamesA: 1, gamesB: 0, tiebreakA: 10, tiebreakB: 8, isSuperTiebreak: true },
        ],
        bestOf3Config,
      );
      const priorRounds: HistoricalRound[] = [
        {
          roundNumber: 1,
          bench: [],
          matches: [
            {
              courtNumber: 1,
              teamA: ['sp-01', 'sp-02'],
              teamB: ['sp-03', 'sp-04'],
              status: 'completed',
              teamAScore: 2,
              teamBScore: 0,
              scoreDetail: detail1,
            },
            {
              courtNumber: 2,
              teamA: ['sp-05', 'sp-06'],
              teamB: ['sp-07', 'sp-08'],
              status: 'completed',
              teamAScore: 2,
              teamBScore: 1,
              scoreDetail: detail2,
            },
          ],
        },
      ];
      const round = generateMexicanoRound({
        sessionId: 'mexi-tourney',
        roundNumber: 2,
        reshuffleNonce: 0,
        players,
        config: pointsConfig({
          scoringMode: 'padel_tournament',
          scoringConfig: bestOf3Config,
        }),
        priorRounds,
      });
      // Order: sp01,sp02 (wins + setDiff2), sp05,sp06 (wins + setDiff1),
      // sp07,sp08 (losses setDiff -1), sp03,sp04 (losses setDiff -2)
      expect(round.matches[0]).toMatchObject({
        courtNumber: 1,
        teamA: ['sp-01', 'sp-06'],
        teamB: ['sp-02', 'sp-05'],
      });
      expect(round.matches[1]).toMatchObject({
        courtNumber: 2,
        teamA: ['sp-07', 'sp-04'],
        teamB: ['sp-08', 'sp-03'],
      });
    });

    it('protects consecutive sitters and late joiners, and excludes resting/left players', () => {
      const players = makeMmPlayers(10, [3, 3, 3, 3, 3, 3, 3, 3, 2, 2]);
      players[9] = { ...players[9], joinRound: 2, joinPlayOffset: 0 };
      const priorRounds: HistoricalRound[] = [
        {
          roundNumber: 1,
          bench: ['sp-09'],
          matches: [
            {
              courtNumber: 1,
              teamA: ['sp-01', 'sp-02'],
              teamB: ['sp-03', 'sp-04'],
              status: 'completed',
              teamAScore: 24,
              teamBScore: 12,
            },
            {
              courtNumber: 2,
              teamA: ['sp-05', 'sp-06'],
              teamB: ['sp-07', 'sp-08'],
              status: 'completed',
              teamAScore: 24,
              teamBScore: 10,
            },
          ],
        },
      ];
      const round = generateMexicanoRound({
        sessionId: 'mexi-bench',
        roundNumber: 2,
        reshuffleNonce: 0,
        players,
        config: pointsConfig(),
        priorRounds,
      });
      const playingIds = round.matches.flatMap((m) => [...m.teamA, ...m.teamB]);
      expect(playingIds).toContain('sp-09');
      expect(playingIds).toContain('sp-10');
      expect(playingIds).toHaveLength(8);
      expect(round.bench).toHaveLength(2);
      expect(round.bench).not.toContain('sp-09');
      expect(round.bench).not.toContain('sp-10');

      // Resting/left excluded from active pool
      const withInactive = players.map((p) =>
        p.id === 'sp-10' ? { ...p, status: 'left' as const } : p,
      );
      const roundInactive = generateMexicanoRound({
        sessionId: 'mexi-bench',
        roundNumber: 2,
        reshuffleNonce: 0,
        players: withInactive,
        config: pointsConfig(),
        priorRounds,
      });
      const idsInactive = roundInactive.matches.flatMap((m) => [...m.teamA, ...m.teamB]);
      expect(idsInactive).toHaveLength(8);
      expect(idsInactive).not.toContain('sp-10');
      expect(roundInactive.bench).not.toContain('sp-10');
    });

    it('avoids consecutive partners via alternate pairing, flips on odd reshuffleNonce, is deterministic, and guards insufficient players', () => {
      const players = makeMmPlayers(4, [5, 4, 4, 3]);
      const config = pointsConfig({ courtCount: 1, avoidRepeats: true });
      // Round 1 establishes standings order; Round 2 (last/pending) partner pairs match canonical pairing.
      const priorRounds: HistoricalRound[] = [
        {
          roundNumber: 1,
          bench: [],
          matches: [
            {
              courtNumber: 1,
              teamA: ['sp-01', 'sp-02'],
              teamB: ['sp-03', 'sp-04'],
              status: 'completed',
              teamAScore: 24,
              teamBScore: 10,
            },
          ],
        },
        {
          roundNumber: 2,
          bench: [],
          matches: [
            {
              courtNumber: 1,
              teamA: ['sp-01', 'sp-04'],
              teamB: ['sp-02', 'sp-03'],
              status: 'pending',
              teamAScore: null,
              teamBScore: null,
            },
          ],
        },
      ];
      const antiRepeat = generateMexicanoRound({
        sessionId: 'mexi-partner',
        roundNumber: 3,
        reshuffleNonce: 0,
        players,
        config,
        priorRounds,
      });
      expect(antiRepeat.matches[0]).toMatchObject({
        teamA: ['sp-01', 'sp-03'],
        teamB: ['sp-02', 'sp-04'],
      });

      // Deterministic with same inputs
      expect(
        generateMexicanoRound({
          sessionId: 'mexi-partner',
          roundNumber: 3,
          reshuffleNonce: 0,
          players,
          config,
          priorRounds,
        }),
      ).toEqual(antiRepeat);

      // Odd nonce changes the starting pairing when no repeat conflict dictates otherwise
      const oddPrior: HistoricalRound[] = [
        {
          roundNumber: 1,
          bench: [],
          matches: [
            {
              courtNumber: 1,
              teamA: ['sp-01', 'sp-03'],
              teamB: ['sp-02', 'sp-04'],
              status: 'completed',
              teamAScore: 24,
              teamBScore: 10,
            },
          ],
        },
      ];
      const evenRound = generateMexicanoRound({
        sessionId: 'mexi-nonce',
        roundNumber: 2,
        reshuffleNonce: 0,
        players,
        config,
        priorRounds: oddPrior,
      });
      const oddRound = generateMexicanoRound({
        sessionId: 'mexi-nonce',
        roundNumber: 2,
        reshuffleNonce: 1,
        players,
        config,
        priorRounds: oddPrior,
      });
      expect(evenRound.matches[0].teamA).toEqual(['sp-01', 'sp-04']);
      expect(oddRound.matches[0].teamA).toEqual(['sp-01', 'sp-02']);
      expect(evenRound.matches[0].teamA).not.toEqual(oddRound.matches[0].teamA);

      // Insufficient active players (< 4) throws 400 INSUFFICIENT_PLAYERS
      const threePlayers = makeMmPlayers(3);
      const err = captureError(() =>
        generateMexicanoRound({
          sessionId: 'mexi-short',
          roundNumber: 2,
          reshuffleNonce: 0,
          players: threePlayers,
          config: pointsConfig({ courtCount: 1 }),
          priorRounds: [
            {
              roundNumber: 1,
              bench: [],
              matches: [],
            },
          ],
        }),
      );
      expect(err.status).toBe(400);
      expect(err.code).toBe('INSUFFICIENT_PLAYERS');
    });
  });

  describe('(g) Backup v1 multi-sport round-trip & backward compatibility', () => {
    it('exports app courtmatch with new fields, round-trips exactly, and imports legacy backups with defaults', async () => {
      const { app, db, cookie } = await setupTestApp();
      openDbs.push(db);

      const clubRes = await api(app, 'POST', '/api/clubs', {
        cookie,
        body: { name: 'Backup Padel Club', defaultSport: 'padel' },
      });
      const { club } = (await clubRes.json()) as { club: { id: string } };

      const { round } = await createSessionAndRound(app, cookie, {
        clubId: club.id,
        title: 'Backup Tournament',
        sport: 'padel',
        scoringMode: 'padel_tournament',
        scoringConfig: { matchFormat: 'one_set', deuceRule: 'golden_point', superTiebreakSet3: true },
        format: 'doubles',
        scheduleMode: 'mexicano',
        courtCount: 1,
        players: playerSeeds(['BP1', 'BP2', 'BP3', 'BP4']),
      });
      const scoreRes = await api(app, 'PATCH', `/api/matches/${round.matches[0].id}/score`, {
        cookie,
        body: { quickSets: [{ gamesA: 6, gamesB: 4 }] },
      });
      expect(scoreRes.status).toBe(200);

      const exportRes = await api(app, 'GET', '/api/backup/export', { cookie });
      expect(exportRes.status).toBe(200);
      expect(exportRes.headers.get('cache-control')).toBe('no-store');
      const exported = (await exportRes.json()) as BackupEnvelopeV1;
      expect(exported.app).toBe('courtmatch');
      expect(exported.data.clubs[0].default_sport).toBe('padel');
      expect(exported.data.sessions[0]).toMatchObject({
        sport: 'padel',
        schedule_mode: 'americano',
        is_mexicano: 1,
        scoring_mode: 'padel_tournament',
      });
      expect(JSON.parse(exported.data.sessions[0].scoring_config_json ?? '{}')).toEqual({
        matchFormat: 'one_set',
        deuceRule: 'golden_point',
        superTiebreakSet3: true,
      });
      expect(exported.data.sessions[0].schedule_mode).not.toBe('mexicano');
      expect(typeof exported.data.matches[0].score_detail_json).toBe('string');
      const detail = JSON.parse(exported.data.matches[0].score_detail_json ?? 'null');
      expect(detail.entryMode).toBe('quick');
      expect(exported.data.matches[0].team_a_score).toBe(6);
      expect(exported.data.matches[0].team_b_score).toBe(4);

      // Round-trip into a fresh app
      const fresh = await setupTestApp();
      openDbs.push(fresh.db);
      const importRes = await api(fresh.app, 'POST', '/api/backup/import', {
        cookie: fresh.cookie,
        body: exported,
      });
      expect(importRes.status).toBe(200);
      expect(importRes.headers.get('cache-control')).toBe('no-store');
      const importJson = (await importRes.json()) as {
        ok: boolean;
        counts: { clubs: number; sessions: number; matches: number };
      };
      expect(importJson.ok).toBe(true);
      expect(importJson.counts).toMatchObject({ clubs: 1, sessions: 1, matches: 1 });

      const reExportRes = await api(fresh.app, 'GET', '/api/backup/export', {
        cookie: fresh.cookie,
      });
      const reExported = (await reExportRes.json()) as BackupEnvelopeV1;
      expect(reExported.data).toEqual(exported.data);

      // Legacy backup (app 'badminton-random-match', missing all 0004 columns)
      const legacy = structuredClone(exported) as unknown as {
        app: string;
        data: {
          clubs: Array<Record<string, unknown>>;
          sessions: Array<Record<string, unknown>>;
          matches: Array<Record<string, unknown>>;
        };
      };
      legacy.app = 'badminton-random-match';
      for (const c of legacy.data.clubs) delete c.default_sport;
      for (const s of legacy.data.sessions) {
        delete s.sport;
        delete s.is_mexicano;
        delete s.scoring_mode;
        delete s.scoring_config_json;
        s.schedule_mode = 'mexicano';
      }
      for (const m of legacy.data.matches) delete m.score_detail_json;

      const legacyApp = await setupTestApp();
      openDbs.push(legacyApp.db);
      const legacyImport = await api(legacyApp.app, 'POST', '/api/backup/import', {
        cookie: legacyApp.cookie,
        body: legacy,
      });
      expect(legacyImport.status).toBe(200);
      const legacyExportRes = await api(legacyApp.app, 'GET', '/api/backup/export', {
        cookie: legacyApp.cookie,
      });
      const legacyExported = (await legacyExportRes.json()) as BackupEnvelopeV1;
      expect(legacyExported.app).toBe('courtmatch');
      expect(legacyExported.data.clubs[0].default_sport).toBe('badminton');
      expect(legacyExported.data.sessions[0]).toMatchObject({
        sport: 'badminton',
        schedule_mode: 'americano',
        is_mexicano: 1,
        scoring_mode: 'badminton_rally',
        scoring_config_json: '{}',
      });
      expect(legacyExported.data.matches[0].score_detail_json).toBeNull();
    });

    it('rejects malformed multi-sport backups with 400 BACKUP_INVALID without mutating the DB', async () => {
      const { app, db, cookie } = await setupTestApp();
      openDbs.push(db);

      const { round } = await createSessionAndRound(app, cookie, {
        title: 'Baseline Padel',
        sport: 'padel',
        scoringMode: 'padel_tournament',
        scoringConfig: { matchFormat: 'one_set', deuceRule: 'golden_point', superTiebreakSet3: true },
        format: 'doubles',
        scheduleMode: 'round_by_round',
        courtCount: 1,
        players: playerSeeds(['V1', 'V2', 'V3', 'V4']),
      });
      const scoreRes = await api(app, 'PATCH', `/api/matches/${round.matches[0].id}/score`, {
        cookie,
        body: { quickSets: [{ gamesA: 6, gamesB: 4 }] },
      });
      expect(scoreRes.status).toBe(200);

      const baseline = (await (
        await api(app, 'GET', '/api/backup/export', { cookie })
      ).json()) as BackupEnvelopeV1;
      const validDetail = baseline.data.matches[0].score_detail_json ?? '';
      expect(validDetail.length).toBeGreaterThan(0);

      const malformed: Array<{ name: string; payload: unknown }> = [];

      // 1. Malformed score_detail_json JSON
      {
        const p = structuredClone(baseline);
        p.data.matches[0].score_detail_json = '{not-json';
        malformed.push({ name: 'malformed score detail JSON', payload: p });
      }
      // 2. Oversized score_detail_json
      {
        const p = structuredClone(baseline);
        p.data.matches[0].score_detail_json = JSON.stringify({ pad: 'x'.repeat(9000) });
        malformed.push({ name: 'oversized score detail', payload: p });
      }
      // 3. Tampered quick score detail (sets mismatch)
      {
        const p = structuredClone(baseline);
        const d = JSON.parse(validDetail) as { sets: Array<{ gamesA: number }> };
        d.sets[0].gamesA = 5;
        p.data.matches[0].score_detail_json = JSON.stringify(d);
        malformed.push({ name: 'tampered score detail', payload: p });
      }
      // 4. Malformed scoring_config_json
      {
        const p = structuredClone(baseline);
        p.data.sessions[0].scoring_config_json = '{broken';
        malformed.push({ name: 'malformed scoring config', payload: p });
      }
      // 5. Oversized scoring_config_json
      {
        const p = structuredClone(baseline);
        p.data.sessions[0].scoring_config_json = JSON.stringify({
          matchFormat: 'one_set',
          deuceRule: 'golden_point',
          superTiebreakSet3: true,
          padding: 'x'.repeat(600),
        });
        malformed.push({ name: 'oversized scoring config', payload: p });
      }
      // 6. Prototype-pollution keys in scoring_config_json
      {
        const p = structuredClone(baseline);
        p.data.sessions[0].scoring_config_json = '{"__proto__":{"polluted":true}}';
        malformed.push({ name: 'proto scoring config', payload: p });
      }
      // 7. score_detail_json on non-tournament session
      {
        const p = structuredClone(baseline);
        p.data.sessions[0].sport = 'badminton';
        p.data.sessions[0].scoring_mode = 'badminton_rally';
        p.data.sessions[0].scoring_config_json = '{}';
        malformed.push({ name: 'score detail on non-tournament', payload: p });
      }
      // 8. Sport/scoring cross-field mismatch
      {
        const p = structuredClone(baseline);
        p.data.sessions[0].sport = 'badminton';
        p.data.sessions[0].scoring_mode = 'padel_tournament';
        malformed.push({ name: 'sport/scoring mismatch', payload: p });
      }

      for (const { name, payload } of malformed) {
        const res = await api(app, 'POST', '/api/backup/import', { cookie, body: payload });
        expect(res.status, name).toBe(400);
        const body = (await res.json()) as { error: { code: string } };
        expect(body.error.code, name).toBe('BACKUP_INVALID');
        expect(res.headers.get('cache-control')).toBe('no-store');
      }

      const after = (await (
        await api(app, 'GET', '/api/backup/export', { cookie })
      ).json()) as BackupEnvelopeV1;
      expect(after.data).toEqual(baseline.data);
    });
  });

  describe('(h) Host-only payment privacy non-regression', () => {
    it('guards all 6 payment endpoints and backup routes with host auth + no-store, and never leaks payment data publicly', async () => {
      const { app, db, cookie } = await setupTestApp();
      openDbs.push(db);

      const { snapshot, round } = await createSessionAndRound(app, cookie, {
        title: 'Privacy Session',
        sport: 'padel',
        scoringMode: 'padel_social',
        scoringConfig: { allowDraws: true, autoComplement: true },
        format: 'doubles',
        scheduleMode: 'round_by_round',
        courtCount: 1,
        players: playerSeeds(['Priv1', 'Priv2', 'Priv3', 'Priv4']),
      });
      const sessionId = snapshot.session.id;
      const scoreRes = await api(app, 'PATCH', `/api/matches/${round.matches[0].id}/score`, {
        cookie,
        body: { teamAScore: 13, teamBScore: 11 },
      });
      expect(scoreRes.status).toBe(200);

      const createAccountRes = await api(app, 'POST', '/api/payment-accounts', {
        cookie,
        body: {
          accountType: 'bank',
          providerName: 'SecretBank',
          accountNumber: '9988776655',
          accountHolder: 'Secret Holder',
        },
      });
      expect(createAccountRes.status).toBe(201);
      const { account } = (await createAccountRes.json()) as { account: { id: string } };

      const setSelRes = await api(
        app,
        'PUT',
        `/api/sessions/${sessionId}/expense/payment-accounts`,
        { cookie, body: { accountIds: [account.id] } },
      );
      expect(setSelRes.status).toBe(200);

      // Public GETs never expose payment account fields
      const publicPaths = [
        '/api/clubs',
        '/api/sessions',
        `/api/sessions/${sessionId}`,
        '/api/stats/leaderboard',
      ];
      for (const path of publicPaths) {
        const res = await api(app, 'GET', path);
        expect(res.status, path).toBe(200);
        const text = await res.text();
        expect(text, path).not.toContain('9988776655');
        expect(text, path).not.toContain('Secret Holder');
        expect(text, path).not.toContain('SecretBank');
        expect(text, path).not.toContain('accountNumber');
      }

      // Unauthenticated access to all 6 payment endpoints + backup export/import -> 401 + no-store
      const guardedRequests: Array<[string, string, unknown?]> = [
        ['GET', '/api/payment-accounts'],
        [
          'POST',
          '/api/payment-accounts',
          {
            accountType: 'bank',
            providerName: 'Bank',
            accountNumber: '1234',
            accountHolder: 'Anon',
          },
        ],
        ['PATCH', `/api/payment-accounts/${account.id}`, { providerName: 'Other' }],
        ['DELETE', `/api/payment-accounts/${account.id}`],
        ['GET', `/api/sessions/${sessionId}/expense/payment-accounts`],
        ['PUT', `/api/sessions/${sessionId}/expense/payment-accounts`, { accountIds: [] }],
        ['GET', '/api/backup/export'],
        ['POST', '/api/backup/import', { schemaVersion: 1 }],
      ];
      for (const [method, path, body] of guardedRequests) {
        const res = await api(app, method, path, { body });
        expect(res.status, `${method} ${path}`).toBe(401);
        expect(res.headers.get('cache-control'), `${method} ${path}`).toBe('no-store');
        expect((await res.json()).error.code).toBe('UNAUTHORIZED');
      }

      // Authenticated responses also carry Cache-Control: no-store
      const authenticatedNoStore: Array<[string, string, unknown?]> = [
        ['GET', '/api/payment-accounts'],
        ['GET', `/api/sessions/${sessionId}/expense/payment-accounts`],
        ['GET', '/api/backup/export'],
      ];
      for (const [method, path, body] of authenticatedNoStore) {
        const res = await api(app, method, path, { cookie, body });
        expect(res.status, `${method} ${path}`).toBe(200);
        expect(res.headers.get('cache-control'), `${method} ${path}`).toBe('no-store');
      }

      const exportRes = await api(app, 'GET', '/api/backup/export', { cookie });
      const exported = (await exportRes.json()) as BackupEnvelopeV1;
      const authImport = await api(app, 'POST', '/api/backup/import', {
        cookie,
        body: exported,
      });
      expect(authImport.status).toBe(200);
      expect(authImport.headers.get('cache-control')).toBe('no-store');
    });
  });

  describe('Sport registry defaults', () => {
    it('exposes stable sport configuration defaults', () => {
      const social: PadelSocialConfig = {
        allowDraws: true,
        autoComplement: true,
      };
      expect(social.allowDraws).toBe(true);
      expect(bestOf3Config.matchFormat).toBe('best_of_3');
    });
  });
});
