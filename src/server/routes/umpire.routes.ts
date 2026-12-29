import { Hono, type Context, type MiddlewareHandler } from 'hono';
import {
  createInitialBadmintonLiveDetail,
  MAX_BADMINTON_LIVE_JSON_BYTES,
  replayBadmintonLiveState,
} from '../../shared/scoring/badminton-live.js';
import { utf8ByteLength } from '../../shared/sports.js';
import {
  AppError,
  type BadmintonLiveScoreDetail,
  type BadmintonLiveState,
  type CourtScoreboardResponse,
  type FinishLiveMatchResponse,
  type LiveScoreUpdateResponse,
  type RoundStatus,
  type SetUmpirePinResponse,
  type UmpireLockResponse,
  type UmpireUnlockResponse,
} from '../../shared/types.js';
import {
  validateCourtNumberParam,
  validateFinishLiveMatch,
  validateLiveScorePatch,
  validateSetUmpirePin,
  validateUmpireUnlock,
} from '../../shared/validation.js';
import { isRequestHostAuthenticated, type AuthConfig } from '../auth/middleware.js';
import { isHttpsRequest, sha256Bytes } from '../auth/pin.js';
import type { SlidingWindowRateLimiter } from '../auth/rate-limit.js';
import {
  buildUmpireClearCookieHeader,
  buildUmpireSetCookieHeader,
  buildUmpireUnlockRateLimitKey,
  createUmpireCookieValue,
  generateRandomUmpirePin,
  generateUmpirePinSalt,
  hashUmpirePin,
  resolveUmpireCookie,
  verifyUmpirePin,
  type VerifiedUmpireCookie,
} from '../auth/umpire.js';
import type { RoundsRepository } from '../repositories/rounds.repo.js';
import type { SessionsRepository } from '../repositories/sessions.repo.js';
import type { StatsRepository } from '../repositories/stats.repo.js';
import type { ClientIpResolver } from './auth.routes.js';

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

export function createUmpireRoutes(deps: {
  sessionsRepo: SessionsRepository;
  roundsRepo: RoundsRepository;
  statsRepo: StatsRepository;
  authConfig: AuthConfig;
  hostGuard: MiddlewareHandler;
  rateLimiter: SlidingWindowRateLimiter;
  clientIpResolver: ClientIpResolver;
  nowMs: () => number;
  nowIso: () => string;
}) {
  const routes = new Hono();
  const trustProxy = deps.authConfig.trustProxy === true;

  type LiveMatchCaller =
    | { kind: 'host' }
    | { kind: 'umpire'; umpire: VerifiedUmpireCookie };

  async function authenticateHostOrUmpire(c: Context): Promise<LiveMatchCaller> {
    const isHost = await isRequestHostAuthenticated(c, deps.authConfig);
    if (isHost) {
      return { kind: 'host' };
    }

    const umpire = await resolveUmpireCookie(c, deps.authConfig);
    if (!umpire) {
      throw new AppError(401, 'UNAUTHORIZED', 'Host or umpire authentication required.');
    }

    return { kind: 'umpire', umpire };
  }

  function authorizeUmpireScope(
    caller: LiveMatchCaller,
    ctx: {
      sessionId: string;
      courtNumber: number;
      umpirePinHash: string | null;
      umpirePinSalt: string | null;
      umpirePinVersion: number;
    },
  ): void {
    if (caller.kind === 'host') return;

    const { umpire } = caller;
    if (umpire.sid !== ctx.sessionId) {
      throw new AppError(403, 'FORBIDDEN', 'Umpire is not authorized for this session.');
    }

    if (
      !ctx.umpirePinHash ||
      !ctx.umpirePinSalt ||
      umpire.pv !== ctx.umpirePinVersion
    ) {
      throw new AppError(401, 'UNAUTHORIZED', 'Umpire session has expired or been revoked.');
    }

    if (umpire.court !== ctx.courtNumber) {
      throw new AppError(
        403,
        'FORBIDDEN',
        `Umpire is scoped to court ${umpire.court} and cannot modify court ${ctx.courtNumber}.`,
      );
    }
  }

  // 1. Host POST /api/sessions/:id/umpire-pin
  routes.post('/sessions/:id/umpire-pin', deps.hostGuard, async (c) => {
    const sessionId = c.req.param('id');
    const input = validateSetUmpirePin(await readJsonBody(c.req));

    const session = await deps.sessionsRepo.getSessionUmpireAuth(sessionId);
    if (!session) {
      throw new AppError(404, 'NOT_FOUND', 'Session not found.');
    }
    if (session.sport !== 'badminton') {
      throw new AppError(
        400,
        'VALIDATION_ERROR',
        'Umpire PIN is only supported for badminton sessions.',
        { field: 'sport', sport: session.sport },
      );
    }
    if (session.status !== 'active') {
      throw new AppError(
        409,
        'SESSION_NOT_ACTIVE',
        'Cannot manage umpire PIN for a completed session.',
      );
    }

    if (input.enabled) {
      const pin = input.pin ?? generateRandomUmpirePin();
      const salt = generateUmpirePinSalt();
      const hash = await hashUmpirePin(pin, salt);
      const { pinVersion } = await deps.sessionsRepo.setSessionUmpirePin(
        sessionId,
        hash,
        salt,
        deps.nowIso(),
      );
      const response: SetUmpirePinResponse = {
        enabled: true,
        pin,
        pinVersion,
      };
      return c.json(response, 200);
    }

    const { pinVersion } = await deps.sessionsRepo.clearSessionUmpirePin(
      sessionId,
      deps.nowIso(),
    );
    const response: SetUmpirePinResponse = {
      enabled: false,
      pinVersion,
    };
    return c.json(response, 200);
  });

  // 2. Public POST /api/sessions/:id/umpire/unlock
  routes.post('/sessions/:id/umpire/unlock', async (c) => {
    const sessionId = c.req.param('id');
    const nowMs = deps.nowMs();
    const clientIp = deps.clientIpResolver(c);
    const rlKey = buildUmpireUnlockRateLimitKey(clientIp, sessionId);

    const limitCheck = deps.rateLimiter.check(rlKey, nowMs);
    if (!limitCheck.allowed) {
      c.header('Retry-After', String(limitCheck.retryAfterSeconds));
      return c.json(
        {
          error: {
            code: 'RATE_LIMITED',
            message: 'Too many failed umpire PIN attempts. Please try again later.',
            details: { retryAfterSeconds: limitCheck.retryAfterSeconds },
          },
        },
        429,
      );
    }

    const input = validateUmpireUnlock(await readJsonBody(c.req));

    const session = await deps.sessionsRepo.getSessionUmpireAuth(sessionId);
    if (!session) {
      throw new AppError(404, 'NOT_FOUND', 'Session not found.');
    }
    if (session.sport !== 'badminton') {
      throw new AppError(
        400,
        'VALIDATION_ERROR',
        'Umpire unlock is only supported for badminton sessions.',
        { field: 'sport', sport: session.sport },
      );
    }
    if (session.status !== 'active') {
      throw new AppError(
        409,
        'SESSION_NOT_ACTIVE',
        'Cannot unlock umpire for a completed session.',
      );
    }
    if (input.courtNumber > session.courtCount) {
      throw new AppError(
        400,
        'VALIDATION_ERROR',
        `courtNumber must be between 1 and ${session.courtCount}.`,
        { field: 'courtNumber', courtCount: session.courtCount },
      );
    }
    if (!session.umpirePinHash || !session.umpirePinSalt) {
      throw new AppError(
        409,
        'UMPIRE_NOT_ENABLED',
        'Umpire PIN is not enabled for this session.',
      );
    }

    const valid = await verifyUmpirePin(
      input.pin,
      session.umpirePinSalt,
      session.umpirePinHash,
    );
    if (!valid) {
      deps.rateLimiter.recordFailure(rlKey, nowMs);
      throw new AppError(401, 'INVALID_PIN', 'Invalid umpire PIN.');
    }

    const cookieVal = await createUmpireCookieValue({
      sid: session.id,
      court: input.courtNumber,
      pv: session.umpirePinVersion,
      hostPin: deps.authConfig.hostPin,
      sessionSecret: deps.authConfig.sessionSecret,
      nowMs,
    });
    if (!cookieVal) {
      throw new AppError(
        503,
        'HOST_PIN_NOT_CONFIGURED',
        'Server signing secret is not configured.',
      );
    }

    deps.rateLimiter.reset(rlKey);
    const secure = isHttpsRequest(c.req.url, c.req.header('x-forwarded-proto'), trustProxy);
    c.header('Set-Cookie', buildUmpireSetCookieHeader(cookieVal, secure));

    const response: UmpireUnlockResponse = {
      isUmpire: true,
      sessionId: session.id,
      courtNumber: input.courtNumber,
      pinVersion: session.umpirePinVersion,
    };
    return c.json(response, 200);
  });

  // 3. Public POST /api/sessions/:id/umpire/lock
  routes.post('/sessions/:id/umpire/lock', (c) => {
    const secure = isHttpsRequest(c.req.url, c.req.header('x-forwarded-proto'), trustProxy);
    c.header('Set-Cookie', buildUmpireClearCookieHeader(secure));
    const response: UmpireLockResponse = { isUmpire: false };
    return c.json(response, 200);
  });

  // 4. Public GET /api/sessions/:id/courts/:courtNumber/scoreboard (Weak ETag + 304)
  routes.get('/sessions/:id/courts/:courtNumber/scoreboard', async (c) => {
    const sessionId = c.req.param('id');
    const courtNumber = validateCourtNumberParam(c.req.param('courtNumber'), 6);

    const session = await deps.sessionsRepo.getSessionUmpireAuth(sessionId);
    if (!session) {
      throw new AppError(404, 'NOT_FOUND', 'Session not found.');
    }
    if (courtNumber > session.courtCount) {
      throw new AppError(
        400,
        'VALIDATION_ERROR',
        `courtNumber must be between 1 and ${session.courtCount}.`,
        { field: 'courtNumber', courtCount: session.courtCount },
      );
    }

    const umpireEnabled = Boolean(session.umpirePinHash && session.umpirePinSalt);
    const [isHost, umpireCookie, courtMatch] = await Promise.all([
      isRequestHostAuthenticated(c, deps.authConfig),
      resolveUmpireCookie(c, deps.authConfig),
      deps.roundsRepo.getCourtScoreboardMatch(sessionId, courtNumber),
    ]);

    const isUmpireForCourt = Boolean(
      umpireCookie &&
        session.status === 'active' &&
        session.sport === 'badminton' &&
        umpireEnabled &&
        umpireCookie.sid === session.id &&
        umpireCookie.court === courtNumber &&
        umpireCookie.pv === session.umpirePinVersion,
    );

    const fingerprint = [
      'scoreboard',
      session.id,
      session.updatedAt,
      session.status,
      umpireEnabled ? '1' : '0',
      String(courtNumber),
      isHost ? '1' : '0',
      isUmpireForCourt ? '1' : '0',
      courtMatch ? courtMatch.id : 'none',
      courtMatch ? courtMatch.status : '',
      courtMatch && courtMatch.teamAScore !== null ? String(courtMatch.teamAScore) : '',
      courtMatch && courtMatch.teamBScore !== null ? String(courtMatch.teamBScore) : '',
      courtMatch ? courtMatch.updatedAt : '',
      courtMatch?.rawScoreDetailJson ?? '',
    ].join('|');

    const etag = await computeWeakEtag(fingerprint);
    c.header('ETag', etag);
    c.header('Cache-Control', 'private, no-cache');
    c.header('Vary', 'Cookie');

    if (matchesIfNoneMatch(c.req.header('if-none-match'), etag)) {
      return c.body(null, 304);
    }

    let matchPayload: CourtScoreboardResponse['match'] = null;
    if (courtMatch) {
      let liveState: BadmintonLiveState | null = null;
      if (session.sport === 'badminton') {
        if (courtMatch.scoreDetail) {
          liveState = replayBadmintonLiveState(courtMatch.scoreDetail, {
            format: session.format,
            targetScore: session.targetScore,
            scheduleMode: session.scheduleMode,
          });
        } else if (courtMatch.status === 'pending') {
          const initialDetail = createInitialBadmintonLiveDetail({
            teamA: courtMatch.teamA.map((p) => p.id),
            teamB: courtMatch.teamB.map((p) => p.id),
          });
          liveState = replayBadmintonLiveState(initialDetail, {
            format: session.format,
            targetScore: session.targetScore,
            scheduleMode: session.scheduleMode,
          });
        }
      }

      matchPayload = {
        id: courtMatch.id,
        roundId: courtMatch.roundId,
        roundNumber: courtMatch.roundNumber,
        courtNumber: courtMatch.courtNumber,
        status: courtMatch.status,
        teamA: courtMatch.teamA,
        teamB: courtMatch.teamB,
        teamAScore: courtMatch.teamAScore,
        teamBScore: courtMatch.teamBScore,
        scoreDetail: courtMatch.scoreDetail,
        liveState,
        updatedAt: courtMatch.updatedAt,
      };
    }

    const response: CourtScoreboardResponse = {
      session: {
        id: session.id,
        title: session.title,
        status: session.status,
        sport: session.sport,
        format: session.format,
        scheduleMode: session.scheduleMode,
        courtCount: session.courtCount,
        targetScore: session.targetScore,
        umpireEnabled,
      },
      auth: {
        isHost,
        isUmpireForCourt,
      },
      courtNumber,
      match: matchPayload,
    };
    return c.json(response, 200);
  });

  // 5. Host OR Court-Scoped Umpire PATCH /api/matches/:matchId/live-score
  routes.patch('/matches/:matchId/live-score', async (c) => {
    const caller = await authenticateHostOrUmpire(c);
    const matchId = c.req.param('matchId');
    const ctx = await deps.roundsRepo.getMatchWithLiveContext(matchId);
    if (!ctx) {
      throw new AppError(404, 'NOT_FOUND', 'Match not found.');
    }

    authorizeUmpireScope(caller, {
      sessionId: ctx.sessionId,
      courtNumber: ctx.match.courtNumber,
      umpirePinHash: ctx.umpirePinHash,
      umpirePinSalt: ctx.umpirePinSalt,
      umpirePinVersion: ctx.umpirePinVersion,
    });

    if (ctx.sessionStatus !== 'active') {
      throw new AppError(
        409,
        'SESSION_NOT_ACTIVE',
        'Cannot update live score for a completed session.',
      );
    }
    if (ctx.sport !== 'badminton') {
      throw new AppError(
        400,
        'VALIDATION_ERROR',
        'Live badminton scoring is only supported for badminton sessions.',
        { field: 'sport', sport: ctx.sport },
      );
    }
    if (ctx.match.status !== 'pending') {
      throw new AppError(
        409,
        'MATCH_ALREADY_COMPLETED',
        'Match is already completed and cannot be updated via live-score.',
      );
    }

    const input = validateLiveScorePatch(await readJsonBody(c.req), {
      format: ctx.format,
      teamA: ctx.match.teamA,
      teamB: ctx.match.teamB,
    });

    const currentRevision = ctx.match.scoreDetail ? ctx.match.scoreDetail.revision : 0;
    if (input.expectedRevision !== undefined && input.expectedRevision !== currentRevision) {
      const serverDetail =
        ctx.match.scoreDetail ??
        createInitialBadmintonLiveDetail({
          teamA: ctx.match.teamA,
          teamB: ctx.match.teamB,
        });
      const serverLiveState = replayBadmintonLiveState(serverDetail, {
        format: ctx.format,
        targetScore: ctx.targetScore,
        scheduleMode: ctx.scheduleMode,
      });

      throw new AppError(
        409,
        'REVISION_CONFLICT',
        'Live score revision conflict. Refresh to latest match state.',
        {
          currentRevision,
          expectedRevision: input.expectedRevision,
          match: ctx.match,
          liveState: serverLiveState,
        },
      );
    }

    const liveState = replayBadmintonLiveState(input.detail, {
      format: ctx.format,
      targetScore: ctx.targetScore,
      scheduleMode: ctx.scheduleMode,
    });

    if (liveState.scoreA > 99 || liveState.scoreB > 99) {
      throw new AppError(
        400,
        'VALIDATION_ERROR',
        'Scores must be between 0 and 99.',
      );
    }

    const persistedDetail: BadmintonLiveScoreDetail = {
      ...input.detail,
      revision: currentRevision + 1,
    };
    const serialized = JSON.stringify(persistedDetail);
    if (utf8ByteLength(serialized) > MAX_BADMINTON_LIVE_JSON_BYTES) {
      throw new AppError(
        400,
        'VALIDATION_ERROR',
        `detail exceeds maximum size of ${MAX_BADMINTON_LIVE_JSON_BYTES} bytes.`,
        { field: 'detail', maxBytes: MAX_BADMINTON_LIVE_JSON_BYTES },
      );
    }

    const newRoundStatus: RoundStatus =
      ctx.roundStatus === 'pending' ? 'in_progress' : ctx.roundStatus;

    const match = await deps.roundsRepo.saveLiveMatchScore({
      matchId,
      roundId: ctx.roundId,
      sessionId: ctx.sessionId,
      teamAScore: liveState.scoreA,
      teamBScore: liveState.scoreB,
      matchStatus: 'pending',
      scoreDetailJson: serialized,
      newRoundStatus,
      now: deps.nowIso(),
    });

    const response: LiveScoreUpdateResponse = {
      match,
      liveState,
    };
    return c.json(response, 200);
  });

  // 6. Host OR Court-Scoped Umpire POST /api/matches/:matchId/finish-live
  routes.post('/matches/:matchId/finish-live', async (c) => {
    const caller = await authenticateHostOrUmpire(c);
    const matchId = c.req.param('matchId');
    const ctx = await deps.roundsRepo.getMatchWithLiveContext(matchId);
    if (!ctx) {
      throw new AppError(404, 'NOT_FOUND', 'Match not found.');
    }

    authorizeUmpireScope(caller, {
      sessionId: ctx.sessionId,
      courtNumber: ctx.match.courtNumber,
      umpirePinHash: ctx.umpirePinHash,
      umpirePinSalt: ctx.umpirePinSalt,
      umpirePinVersion: ctx.umpirePinVersion,
    });

    if (ctx.sessionStatus !== 'active') {
      throw new AppError(
        409,
        'SESSION_NOT_ACTIVE',
        'Cannot finish match for a completed session.',
      );
    }
    if (ctx.sport !== 'badminton') {
      throw new AppError(
        400,
        'VALIDATION_ERROR',
        'Live badminton scoring is only supported for badminton sessions.',
        { field: 'sport', sport: ctx.sport },
      );
    }
    if (ctx.match.status !== 'pending') {
      throw new AppError(
        409,
        'MATCH_ALREADY_COMPLETED',
        'Match is already completed.',
      );
    }

    const input = validateFinishLiveMatch(await readJsonBody(c.req), {
      format: ctx.format,
      teamA: ctx.match.teamA,
      teamB: ctx.match.teamB,
    });

    const liveState = replayBadmintonLiveState(input.detail, {
      format: ctx.format,
      targetScore: ctx.targetScore,
      scheduleMode: ctx.scheduleMode,
    });

    if (liveState.scoreA > 99 || liveState.scoreB > 99) {
      throw new AppError(
        400,
        'VALIDATION_ERROR',
        'Final scores must be between 0 and 99.',
      );
    }

    if (ctx.scheduleMode === 'americano' || ctx.scheduleMode === 'mexicano') {
      const total = liveState.scoreA + liveState.scoreB;
      if (!input.allowAmericanoOverride && total !== ctx.targetScore) {
        throw new AppError(
          400,
          'VALIDATION_ERROR',
          `Americano scores must add up to ${ctx.targetScore} (or set allowAmericanoOverride: true).`,
          { expectedTotal: ctx.targetScore, actualTotal: total },
        );
      }
    } else if (liveState.scoreA === liveState.scoreB) {
      throw new AppError(
        400,
        'VALIDATION_ERROR',
        'Scores cannot be tied in standard badminton mode.',
      );
    }

    const currentRevision = ctx.match.scoreDetail ? ctx.match.scoreDetail.revision : 0;
    const nowMs = deps.nowMs();
    const endedAtMs =
      input.detail.endedAtMs !== null
        ? input.detail.endedAtMs
        : Math.max(nowMs, input.detail.startedAtMs ?? 0);

    const persistedDetail: BadmintonLiveScoreDetail = {
      ...input.detail,
      endedAtMs,
      revision: currentRevision + 1,
    };
    const serialized = JSON.stringify(persistedDetail);
    if (utf8ByteLength(serialized) > MAX_BADMINTON_LIVE_JSON_BYTES) {
      throw new AppError(
        400,
        'VALIDATION_ERROR',
        `detail exceeds maximum size of ${MAX_BADMINTON_LIVE_JSON_BYTES} bytes.`,
        { field: 'detail', maxBytes: MAX_BADMINTON_LIVE_JSON_BYTES },
      );
    }

    const allCompleted = ctx.siblingMatches.every(
      (m) => m.id === matchId || m.status === 'completed',
    );
    const newRoundStatus: RoundStatus = allCompleted ? 'completed' : 'in_progress';

    const match = await deps.roundsRepo.saveLiveMatchScore({
      matchId,
      roundId: ctx.roundId,
      sessionId: ctx.sessionId,
      teamAScore: liveState.scoreA,
      teamBScore: liveState.scoreB,
      matchStatus: 'completed',
      scoreDetailJson: serialized,
      newRoundStatus,
      now: deps.nowIso(),
    });

    const leaderboard = await deps.statsRepo.getSessionLeaderboard(
      ctx.sessionId,
      ctx.scheduleMode,
    );

    const response: FinishLiveMatchResponse = {
      match,
      roundStatus: newRoundStatus,
      leaderboard,
    };
    return c.json(response, 200);
  });

  return routes;
}
