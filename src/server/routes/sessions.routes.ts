import { Hono, type MiddlewareHandler } from 'hono';
import {
  computeBusyPlayerIds,
  generateFullSchedule,
  generateMexicanoRound,
  generateNextRound,
} from '../../shared/matchmaking/engine.js';
import {
  AppError,
  type CourtQueueSlotDto,
  type GeneratedRound,
  type MatchDto,
  type MatchmakingConfig,
  type MatchmakingPlayer,
  type RoundDto,
  type SessionDto,
  type SessionPlayerDto,
  type SessionSnapshotDto,
  type SessionStatus,
} from '../../shared/types.js';
import {
  parseSportFilterQuery,
  validateAddSessionPlayer,
  validateCreateSession,
  validateUpdateSession,
  validateUpdateSessionPlayer,
} from '../../shared/validation.js';
import { sha256Bytes } from '../auth/pin.js';
import type { ClubsRepository } from '../repositories/clubs.repo.js';
import type { ExpensesRepository } from '../repositories/expenses.repo.js';
import type { RoundsRepository } from '../repositories/rounds.repo.js';
import type {
  ResolvedSessionPlayerSeed,
  SessionsRepository,
} from '../repositories/sessions.repo.js';
import type { StatsRepository } from '../repositories/stats.repo.js';

async function readJsonBody(req: { json: () => Promise<unknown> }): Promise<unknown> {
  try {
    return await req.json();
  } catch {
    throw new AppError(400, 'VALIDATION_ERROR', 'Request body must be valid JSON.');
  }
}

async function computeWeakEtag(fingerprint: string): Promise<string> {
  const digest = await sha256Bytes(fingerprint);
  let hex = '';
  for (let i = 0; i < 8; i += 1) {
    hex += digest[i].toString(16).padStart(2, '0');
  }
  return `W/"${hex}"`;
}

function matchesIfNoneMatch(headerValue: string | undefined, etag: string): boolean {
  if (!headerValue) return false;
  const normalizedTarget = etag.replace(/^W\//, '');
  for (const part of headerValue.split(',')) {
    const trimmed = part.trim();
    if (trimmed === '*') return true;
    if (trimmed === etag || trimmed.replace(/^W\//, '') === normalizedTarget) {
      return true;
    }
  }
  return false;
}

function derivePerCourtSnapshot(
  session: SessionDto,
  players: readonly SessionPlayerDto[],
  rounds: readonly RoundDto[],
): { freeBench: string[]; courtSlots: CourtQueueSlotDto[] } {
  const slotsNeeded = session.format === 'singles' ? 2 : 4;
  const busyPlayerIds = computeBusyPlayerIds(rounds);
  const freeBench = players
    .filter((p) => p.status === 'active' && !busyPlayerIds.has(p.id))
    .map((p) => p.id);

  const courtSlots: CourtQueueSlotDto[] = [];
  for (let courtNumber = 1; courtNumber <= session.courtCount; courtNumber += 1) {
    const courtEntries: Array<{ round: RoundDto; match: MatchDto }> = [];
    for (const round of rounds) {
      const match = round.matches.find((m) => m.courtNumber === courtNumber);
      if (match) {
        courtEntries.push({ round, match });
      }
    }

    const courtMatchNumber = courtEntries.length;
    const latest = courtEntries.length > 0 ? courtEntries[courtEntries.length - 1] : null;
    const roundId = latest ? latest.round.id : null;
    const roundStatus = latest ? latest.round.status : null;
    const match = latest ? latest.match : null;
    const warnings = latest
      ? latest.round.warnings.filter((w) => w.courtNumber === courtNumber)
      : [];
    const freePlayerCount = freeBench.length;
    const canGenerateNext =
      session.status === 'active' &&
      (roundStatus === null || roundStatus === 'completed') &&
      freePlayerCount >= slotsNeeded;

    courtSlots.push({
      courtNumber,
      courtMatchNumber,
      roundId,
      roundStatus,
      match,
      warnings,
      canGenerateNext,
      freePlayerCount,
    });
  }

  return { freeBench, courtSlots };
}

export function createSessionsRoutes(deps: {
  clubsRepo: ClubsRepository;
  sessionsRepo: SessionsRepository;
  roundsRepo: RoundsRepository;
  expensesRepo: ExpensesRepository;
  statsRepo: StatsRepository;
  hostGuard: MiddlewareHandler;
  nowIso: () => string;
}) {
  const routes = new Hono();

  async function loadSnapshot(sessionId: string): Promise<SessionSnapshotDto> {
    const session = await deps.sessionsRepo.getSessionById(sessionId);
    if (!session) {
      throw new AppError(404, 'NOT_FOUND', 'Session not found.');
    }

    const [players, rounds, leaderboard, expense] = await Promise.all([
      deps.sessionsRepo.listSessionPlayers(sessionId),
      deps.roundsRepo.listRoundsForSession(sessionId),
      deps.statsRepo.getSessionLeaderboard(sessionId, session.scheduleMode),
      deps.expensesRepo.getSessionExpense(sessionId),
    ]);

    if (session.perCourtQueue) {
      const { freeBench, courtSlots } = derivePerCourtSnapshot(session, players, rounds);
      return {
        session,
        players,
        rounds,
        leaderboard,
        expense,
        freeBench,
        courtSlots,
      };
    }

    return {
      session,
      players,
      rounds,
      leaderboard,
      expense,
    };
  }

  // Public list / archive
  routes.get('/sessions', async (c) => {
    const statusParam = c.req.query('status');
    let status: SessionStatus | undefined;
    if (statusParam !== undefined && statusParam !== '') {
      if (statusParam !== 'active' && statusParam !== 'completed') {
        throw new AppError(400, 'VALIDATION_ERROR', 'status must be "active" or "completed".', {
          field: 'status',
        });
      }
      status = statusParam;
    }

    const clubId = c.req.query('clubId') || undefined;
    const sport = parseSportFilterQuery(c.req.query('sport'));

    const rawLimit = c.req.query('limit');
    let limit = 20;
    if (rawLimit !== undefined && rawLimit !== '') {
      const parsed = Number(rawLimit);
      if (!Number.isInteger(parsed) || parsed < 1 || parsed > 100) {
        throw new AppError(400, 'VALIDATION_ERROR', 'limit must be an integer between 1 and 100.', {
          field: 'limit',
        });
      }
      limit = parsed;
    }

    const rawOffset = c.req.query('offset');
    let offset = 0;
    if (rawOffset !== undefined && rawOffset !== '') {
      const parsed = Number(rawOffset);
      if (!Number.isInteger(parsed) || parsed < 0) {
        throw new AppError(400, 'VALIDATION_ERROR', 'offset must be a non-negative integer.', {
          field: 'offset',
        });
      }
      offset = parsed;
    }

    const result = await deps.sessionsRepo.listSessions({ status, clubId, sport, limit, offset });
    return c.json(result, 200);
  });

  // Public GET /api/sessions/active with weak ETag / 304
  routes.get('/sessions/active', async (c) => {
    const activeId = await deps.sessionsRepo.getLatestActiveSessionId();
    if (!activeId) {
      const etag = 'W/"none"';
      c.header('ETag', etag);
      c.header('Cache-Control', 'no-cache');
      if (matchesIfNoneMatch(c.req.header('if-none-match'), etag)) {
        return c.body(null, 304);
      }
      return c.json({ session: null }, 200);
    }

    const fingerprint = await deps.sessionsRepo.getSessionEtagFingerprint(activeId);
    if (fingerprint) {
      const etag = await computeWeakEtag(fingerprint);
      c.header('ETag', etag);
      c.header('Cache-Control', 'no-cache');
      if (matchesIfNoneMatch(c.req.header('if-none-match'), etag)) {
        return c.body(null, 304);
      }
    }

    const snapshot = await loadSnapshot(activeId);
    return c.json(snapshot, 200);
  });

  // Public GET /api/sessions/:id with weak ETag / 304
  routes.get('/sessions/:id', async (c) => {
    const sessionId = c.req.param('id');
    const fingerprint = await deps.sessionsRepo.getSessionEtagFingerprint(sessionId);
    if (!fingerprint) {
      throw new AppError(404, 'NOT_FOUND', 'Session not found.');
    }

    const etag = await computeWeakEtag(fingerprint);
    c.header('ETag', etag);
    c.header('Cache-Control', 'no-cache');
    if (matchesIfNoneMatch(c.req.header('if-none-match'), etag)) {
      return c.body(null, 304);
    }

    const snapshot = await loadSnapshot(sessionId);
    return c.json(snapshot, 200);
  });

  // Public GET /api/sessions/:id/leaderboard
  routes.get('/sessions/:id/leaderboard', async (c) => {
    const sessionId = c.req.param('id');
    const session = await deps.sessionsRepo.getSessionById(sessionId);
    if (!session) {
      throw new AppError(404, 'NOT_FOUND', 'Session not found.');
    }
    const leaderboard = await deps.statsRepo.getSessionLeaderboard(sessionId, session.scheduleMode);
    return c.json(
      {
        sessionId: session.id,
        scheduleMode: session.scheduleMode,
        leaderboard,
      },
      200,
    );
  });

  // Host POST /api/sessions
  routes.post('/sessions', deps.hostGuard, async (c) => {
    const rawBody = await readJsonBody(c.req);
    let defaultSport: 'badminton' | 'padel' | undefined;
    if (
      typeof rawBody === 'object' &&
      rawBody !== null &&
      !Array.isArray(rawBody) &&
      typeof (rawBody as Record<string, unknown>).clubId === 'string' &&
      ((rawBody as Record<string, unknown>).clubId as string).trim().length > 0
    ) {
      const clubId = ((rawBody as Record<string, unknown>).clubId as string).trim();
      const club = await deps.clubsRepo.getClubById(clubId);
      if (!club) {
        throw new AppError(400, 'VALIDATION_ERROR', 'Specified clubId does not exist.', {
          field: 'clubId',
        });
      }
      defaultSport = club.defaultSport;
    }

    const input = validateCreateSession(rawBody, { defaultSport });

    const linkedIds = input.players
      .map((p) => p.playerId)
      .filter((id): id is string => typeof id === 'string' && id.length > 0);
    const rosterMap = await deps.clubsRepo.getPlayersByIds(linkedIds);

    const resolvedPlayers: ResolvedSessionPlayerSeed[] = input.players.map((seed, idx) => {
      if (seed.playerId) {
        const clubPlayer = rosterMap.get(seed.playerId);
        if (!clubPlayer) {
          throw new AppError(
            400,
            'VALIDATION_ERROR',
            `players[${idx}].playerId does not exist.`,
            { field: `players[${idx}].playerId` },
          );
        }
        return {
          id: crypto.randomUUID(),
          playerId: clubPlayer.id,
          displayName: seed.displayName ?? clubPlayer.name,
          gender: seed.gender !== undefined ? seed.gender : clubPlayer.gender,
          skillLevel: seed.skillLevel ?? clubPlayer.skillLevel,
        };
      }
      return {
        id: crypto.randomUUID(),
        playerId: null,
        displayName: seed.displayName!,
        gender: seed.gender ?? null,
        skillLevel: seed.skillLevel ?? 3,
      };
    });

    const sessionId = crypto.randomUUID();
    const isDynamicPointsMode =
      input.scheduleMode === 'americano' || input.scheduleMode === 'mexicano';
    const mmConfig: MatchmakingConfig = {
      format: input.format,
      genderRule: input.genderRule ?? 'any',
      scheduleMode: input.scheduleMode,
      courtCount: input.courtCount,
      skillBalancing: input.skillBalancing ?? true,
      avoidRepeats: isDynamicPointsMode ? true : (input.avoidRepeats ?? true),
      fairBenchRotation: isDynamicPointsMode ? true : (input.fairBenchRotation ?? true),
      scoringMode: input.scoringMode,
      scoringConfig: input.scoringConfig,
    };

    const mmPlayers: MatchmakingPlayer[] = resolvedPlayers.map((p) => ({
      id: p.id,
      gender: p.gender,
      skillLevel: p.skillLevel,
      status: 'active',
      joinRound: 1,
      joinPlayOffset: 0,
    }));

    let initialRounds: GeneratedRound[] = [];
    if (input.scheduleMode === 'full_schedule') {
      const totalRounds = input.totalRounds ?? 6;
      initialRounds = generateFullSchedule({
        sessionId,
        startRoundNumber: 1,
        totalRounds,
        players: mmPlayers,
        config: mmConfig,
        priorRounds: [],
      });
    } else if (input.perCourtQueue && input.generateFirstRound) {
      const firstRound = generateNextRound({
        sessionId,
        roundNumber: 1,
        reshuffleNonce: 0,
        players: mmPlayers,
        config: mmConfig,
        priorRounds: [],
      });
      initialRounds = firstRound.matches.map((match, idx) => ({
        roundNumber: idx + 1,
        reshuffleNonce: 0,
        matches: [match],
        bench: firstRound.bench,
        warnings: firstRound.warnings.filter((w) => w.courtNumber === match.courtNumber),
      }));
    } else if (input.generateFirstRound) {
      const firstRound =
        input.scheduleMode === 'mexicano'
          ? generateMexicanoRound({
              sessionId,
              roundNumber: 1,
              reshuffleNonce: 0,
              players: mmPlayers,
              config: mmConfig,
              priorRounds: [],
            })
          : generateNextRound({
              sessionId,
              roundNumber: 1,
              reshuffleNonce: 0,
              players: mmPlayers,
              config: mmConfig,
              priorRounds: [],
            });
      initialRounds = [firstRound];
    }

    await deps.sessionsRepo.createSession({
      sessionId,
      input,
      resolvedPlayers,
      initialRounds,
      now: deps.nowIso(),
    });

    const snapshot = await loadSnapshot(sessionId);
    return c.json(snapshot, 201);
  });

  // Host PATCH /api/sessions/:id
  routes.patch('/sessions/:id', deps.hostGuard, async (c) => {
    const sessionId = c.req.param('id');
    const input = validateUpdateSession(await readJsonBody(c.req));
    const session = await deps.sessionsRepo.updateSession(sessionId, input, deps.nowIso());
    return c.json({ session }, 200);
  });

  // Host DELETE /api/sessions/:id
  routes.delete('/sessions/:id', deps.hostGuard, async (c) => {
    const sessionId = c.req.param('id');
    const deleted = await deps.sessionsRepo.deleteSession(sessionId);
    if (!deleted) {
      throw new AppError(404, 'NOT_FOUND', 'Session not found.');
    }
    return c.body(null, 204);
  });

  // Host POST /api/sessions/:id/players (late joiner)
  routes.post('/sessions/:id/players', deps.hostGuard, async (c) => {
    const sessionId = c.req.param('id');
    const session = await deps.sessionsRepo.getSessionById(sessionId);
    if (!session) {
      throw new AppError(404, 'NOT_FOUND', 'Session not found.');
    }

    const input = validateAddSessionPlayer(await readJsonBody(c.req));
    let displayName = input.displayName;
    let gender = input.gender ?? null;
    let skillLevel = input.skillLevel ?? 3;
    const playerId = input.playerId ?? null;

    if (playerId) {
      const clubPlayer = await deps.clubsRepo.getPlayerById(playerId);
      if (!clubPlayer) {
        throw new AppError(400, 'VALIDATION_ERROR', 'Specified playerId does not exist.', {
          field: 'playerId',
        });
      }
      displayName = displayName ?? clubPlayer.name;
      gender = input.gender !== undefined ? input.gender : clubPlayer.gender;
      skillLevel = input.skillLevel ?? clubPlayer.skillLevel;
    }

    if (!displayName) {
      throw new AppError(400, 'VALIDATION_ERROR', 'displayName is required.');
    }

    const player = await deps.sessionsRepo.addLateJoiner({
      sessionId,
      playerId,
      displayName,
      gender,
      skillLevel,
      now: deps.nowIso(),
    });

    return c.json({ player }, 201);
  });

  // Host PATCH /api/sessions/:id/players/:spId
  routes.patch('/sessions/:id/players/:spId', deps.hostGuard, async (c) => {
    const sessionId = c.req.param('id');
    const spId = c.req.param('spId');
    const input = validateUpdateSessionPlayer(await readJsonBody(c.req));
    const player = await deps.sessionsRepo.updateSessionPlayer(
      sessionId,
      spId,
      input,
      deps.nowIso(),
    );
    return c.json({ player }, 200);
  });

  return routes;
}
