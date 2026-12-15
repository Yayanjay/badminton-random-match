import { Hono, type MiddlewareHandler } from 'hono';
import {
  generateFullSchedule,
  generateNextRound,
} from '../../shared/matchmaking/engine.js';
import { applyPlayerSwap } from '../../shared/matchmaking/swap.js';
import {
  AppError,
  type HistoricalRound,
  type MatchmakingConfig,
  type MatchmakingPlayer,
  type RoundDto,
  type RoundStatus,
} from '../../shared/types.js';
import { validateSwapPlayers, validateUpdateMatchScore } from '../../shared/validation.js';
import type { RoundsRepository } from '../repositories/rounds.repo.js';
import type { SessionsRepository } from '../repositories/sessions.repo.js';
import type { StatsRepository } from '../repositories/stats.repo.js';

async function readJsonBody(req: { json: () => Promise<unknown> }): Promise<unknown> {
  try {
    return await req.json();
  } catch {
    throw new AppError(400, 'VALIDATION_ERROR', 'Request body must be valid JSON.');
  }
}

function hasAnyScoredMatch(round: RoundDto): boolean {
  return round.matches.some(
    (m) => m.status === 'completed' || m.teamAScore !== null || m.teamBScore !== null,
  );
}

function assertRoundIsPending(round: RoundDto): void {
  if (round.status !== 'pending' || hasAnyScoredMatch(round)) {
    throw new AppError(
      409,
      'ROUND_ALREADY_STARTED',
      'Round has already started or has scores recorded and can no longer be reshuffled or swapped.',
    );
  }
}

function toHistoricalRound(r: RoundDto): HistoricalRound {
  return {
    roundNumber: r.roundNumber,
    matches: r.matches.map((m) => ({
      courtNumber: m.courtNumber,
      teamA: m.teamA,
      teamB: m.teamB,
    })),
    bench: r.bench,
  };
}

export function createRoundsRoutes(deps: {
  sessionsRepo: SessionsRepository;
  roundsRepo: RoundsRepository;
  statsRepo: StatsRepository;
  hostGuard: MiddlewareHandler;
  nowIso: () => string;
}) {
  const routes = new Hono();

  // Host POST /api/sessions/:id/rounds/generate
  routes.post('/sessions/:id/rounds/generate', deps.hostGuard, async (c) => {
    const sessionId = c.req.param('id');
    const session = await deps.sessionsRepo.getSessionById(sessionId);
    if (!session) {
      throw new AppError(404, 'NOT_FOUND', 'Session not found.');
    }
    if (session.status === 'completed') {
      throw new AppError(409, 'ROUND_ALREADY_STARTED', 'Cannot generate rounds for a completed session.');
    }

    const [players, existingRounds] = await Promise.all([
      deps.sessionsRepo.listSessionPlayers(sessionId),
      deps.roundsRepo.listRoundsForSession(sessionId),
    ]);

    const mmPlayers: MatchmakingPlayer[] = players.map((p) => ({
      id: p.id,
      gender: p.gender,
      skillLevel: p.skillLevel,
      status: p.status,
      joinRound: p.joinRound,
      joinPlayOffset: p.joinPlayOffset,
    }));

    const mmConfig: MatchmakingConfig = {
      format: session.format,
      genderRule: session.genderRule,
      scheduleMode: session.scheduleMode,
      courtCount: session.courtCount,
      skillBalancing: session.rules.skillBalancing,
      avoidRepeats: session.rules.avoidRepeats,
      fairBenchRotation: session.rules.fairBenchRotation,
    };

    if (session.scheduleMode === 'full_schedule') {
      // Preserve started/completed rounds; regenerate unstarted pending future rounds
      const lockedRounds = existingRounds.filter(
        (r) => r.status !== 'pending' || hasAnyScoredMatch(r),
      );
      const pendingRounds = existingRounds.filter(
        (r) => r.status === 'pending' && !hasAnyScoredMatch(r),
      );

      const maxLockedNumber =
        lockedRounds.length > 0 ? Math.max(...lockedRounds.map((r) => r.roundNumber)) : 0;
      const startRoundNumber = maxLockedNumber + 1;
      const targetTotal = Math.max(
        session.totalRounds ?? 6,
        existingRounds.length > 0 ? existingRounds.length : 1,
        startRoundNumber,
      );

      const generated = generateFullSchedule({
        sessionId,
        startRoundNumber,
        totalRounds: targetTotal,
        players: mmPlayers,
        config: mmConfig,
        priorRounds: lockedRounds.map(toHistoricalRound),
      });

      const created = await deps.roundsRepo.persistGeneratedRounds(
        sessionId,
        generated,
        pendingRounds.map((r) => r.id),
        deps.nowIso(),
      );

      return c.json({ round: created[0], rounds: created }, 201);
    }

    // round_by_round or americano: generate next round dynamically
    const nextRoundNumber =
      existingRounds.length > 0
        ? Math.max(...existingRounds.map((r) => r.roundNumber)) + 1
        : 1;

    const generated = generateNextRound({
      sessionId,
      roundNumber: nextRoundNumber,
      reshuffleNonce: 0,
      players: mmPlayers,
      config: mmConfig,
      priorRounds: existingRounds.map(toHistoricalRound),
    });

    const created = await deps.roundsRepo.persistGeneratedRounds(
      sessionId,
      [generated],
      [],
      deps.nowIso(),
    );

    return c.json({ round: created[0] }, 201);
  });

  // Host POST /api/sessions/:id/rounds/:roundId/start (PM Alignment B)
  routes.post('/sessions/:id/rounds/:roundId/start', deps.hostGuard, async (c) => {
    const sessionId = c.req.param('id');
    const roundId = c.req.param('roundId');

    const round = await deps.roundsRepo.getRoundById(sessionId, roundId);
    if (!round) {
      throw new AppError(404, 'NOT_FOUND', 'Round not found.');
    }

    if (round.status === 'completed') {
      throw new AppError(409, 'ROUND_ALREADY_STARTED', 'Round is already completed.');
    }

    if (round.status === 'in_progress') {
      return c.json({ round }, 200);
    }

    const updated = await deps.roundsRepo.markRoundInProgress(sessionId, roundId, deps.nowIso());
    return c.json({ round: updated }, 200);
  });

  // Host POST /api/sessions/:id/rounds/:roundId/reshuffle
  routes.post('/sessions/:id/rounds/:roundId/reshuffle', deps.hostGuard, async (c) => {
    const sessionId = c.req.param('id');
    const roundId = c.req.param('roundId');

    const [session, round] = await Promise.all([
      deps.sessionsRepo.getSessionById(sessionId),
      deps.roundsRepo.getRoundById(sessionId, roundId),
    ]);
    if (!session || !round) {
      throw new AppError(404, 'NOT_FOUND', 'Round or session not found.');
    }

    assertRoundIsPending(round);

    const [players, allRounds] = await Promise.all([
      deps.sessionsRepo.listSessionPlayers(sessionId),
      deps.roundsRepo.listRoundsForSession(sessionId),
    ]);

    const priorRounds = allRounds
      .filter((r) => r.roundNumber < round.roundNumber)
      .map(toHistoricalRound);

    const mmPlayers: MatchmakingPlayer[] = players.map((p) => ({
      id: p.id,
      gender: p.gender,
      skillLevel: p.skillLevel,
      status: p.status,
      joinRound: p.joinRound,
      joinPlayOffset: p.joinPlayOffset,
    }));

    const mmConfig: MatchmakingConfig = {
      format: session.format,
      genderRule: session.genderRule,
      scheduleMode: session.scheduleMode,
      courtCount: session.courtCount,
      skillBalancing: session.rules.skillBalancing,
      avoidRepeats: session.rules.avoidRepeats,
      fairBenchRotation: session.rules.fairBenchRotation,
    };

    const nextNonce = round.reshuffleNonce + 1;
    const generated = generateNextRound({
      sessionId,
      roundNumber: round.roundNumber,
      reshuffleNonce: nextNonce,
      players: mmPlayers,
      config: mmConfig,
      priorRounds,
    });

    const updated = await deps.roundsRepo.replaceRoundAssignments(
      sessionId,
      roundId,
      nextNonce,
      generated,
      deps.nowIso(),
    );

    return c.json({ round: updated }, 200);
  });

  // Host POST /api/sessions/:id/rounds/:roundId/swap
  routes.post('/sessions/:id/rounds/:roundId/swap', deps.hostGuard, async (c) => {
    const sessionId = c.req.param('id');
    const roundId = c.req.param('roundId');
    const { playerAId, playerBId } = validateSwapPlayers(await readJsonBody(c.req));

    const [session, round] = await Promise.all([
      deps.sessionsRepo.getSessionById(sessionId),
      deps.roundsRepo.getRoundById(sessionId, roundId),
    ]);
    if (!session || !round) {
      throw new AppError(404, 'NOT_FOUND', 'Round or session not found.');
    }

    assertRoundIsPending(round);

    const players = await deps.sessionsRepo.listSessionPlayers(sessionId);
    const playerMap = new Map<string, MatchmakingPlayer>();
    for (const p of players) {
      playerMap.set(p.id, {
        id: p.id,
        gender: p.gender,
        skillLevel: p.skillLevel,
        status: p.status,
        joinRound: p.joinRound,
        joinPlayOffset: p.joinPlayOffset,
      });
    }

    const swapped = applyPlayerSwap({
      matches: round.matches.map((m) => ({
        courtNumber: m.courtNumber,
        teamA: m.teamA,
        teamB: m.teamB,
      })),
      bench: round.bench,
      playerAId,
      playerBId,
      playerMap,
      format: session.format,
      genderRule: session.genderRule,
    });

    const updated = await deps.roundsRepo.applySwapToRound(
      sessionId,
      roundId,
      round.matches,
      swapped.matches,
      swapped.bench,
      swapped.warnings,
      deps.nowIso(),
    );

    return c.json({ round: updated }, 200);
  });

  // Host PATCH /api/matches/:matchId/score
  routes.patch('/matches/:matchId/score', deps.hostGuard, async (c) => {
    const matchId = c.req.param('matchId');
    const input = validateUpdateMatchScore(await readJsonBody(c.req));

    const ctx = await deps.roundsRepo.getMatchWithContext(matchId);
    if (!ctx) {
      throw new AppError(404, 'NOT_FOUND', 'Match not found.');
    }

    if (ctx.scheduleMode === 'americano') {
      const total = input.teamAScore + input.teamBScore;
      if (!input.allowAmericanoOverride && total !== ctx.targetScore) {
        throw new AppError(
          400,
          'VALIDATION_ERROR',
          `Americano scores must add up to ${ctx.targetScore} (or set allowAmericanoOverride: true).`,
          { expectedTotal: ctx.targetScore, actualTotal: total },
        );
      }
    } else if (input.teamAScore === input.teamBScore) {
      throw new AppError(
        400,
        'VALIDATION_ERROR',
        'Scores cannot be tied in standard badminton mode.',
      );
    }

    const allCompleted = ctx.siblingMatches.every(
      (m) => m.id === matchId || m.status === 'completed',
    );
    const newRoundStatus: RoundStatus = allCompleted ? 'completed' : 'in_progress';

    const match = await deps.roundsRepo.saveMatchScore({
      matchId,
      roundId: ctx.roundId,
      sessionId: ctx.sessionId,
      teamAScore: input.teamAScore,
      teamBScore: input.teamBScore,
      newRoundStatus,
      now: deps.nowIso(),
    });

    const leaderboard = await deps.statsRepo.getSessionLeaderboard(
      ctx.sessionId,
      ctx.scheduleMode,
    );

    return c.json(
      {
        match,
        roundStatus: newRoundStatus,
        leaderboard,
      },
      200,
    );
  });

  return routes;
}
