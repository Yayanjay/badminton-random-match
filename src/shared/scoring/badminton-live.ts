import { hasForbiddenProtoKey, isPlainObject, utf8ByteLength } from '../sports.js';
import {
  AppError,
  type BadmintonLiveScoreDetail,
  type BadmintonLiveState,
  type BadmintonLiveTeamPositions,
  type BadmintonServiceCourt,
  type BadmintonTeamSide,
  type ScheduleMode,
  type SessionFormat,
} from '../types.js';

export const MAX_BADMINTON_RALLY_HISTORY = 120;
export const MAX_BADMINTON_LIVE_JSON_BYTES = 8192;

const ALLOWED_DETAIL_KEYS = new Set<string>([
  'version',
  'kind',
  'initialTeamA',
  'initialTeamB',
  'initialServerTeam',
  'sidesSwapped',
  'rallyHistory',
  'startedAtMs',
  'endedAtMs',
  'revision',
]);

export interface BadmintonLiveReplayContext {
  format: SessionFormat;
  targetScore: number;
  scheduleMode: ScheduleMode | string;
}

export interface BadmintonLiveMatchValidationContext {
  format: SessionFormat;
  teamA: readonly string[];
  teamB: readonly string[];
}

function fail(message: string, details?: Record<string, unknown>): never {
  throw new AppError(400, 'VALIDATION_ERROR', message, details);
}

function isTeamSide(value: unknown): value is BadmintonTeamSide {
  return value === 'A' || value === 'B';
}

function isNonNegativeSafeInt(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function cloneDetail(detail: BadmintonLiveScoreDetail): BadmintonLiveScoreDetail {
  const initialTeamA = (
    detail.initialTeamA.length === 2
      ? [detail.initialTeamA[0], detail.initialTeamA[1]]
      : [detail.initialTeamA[0]]
  ) as [string] | [string, string];
  const initialTeamB = (
    detail.initialTeamB.length === 2
      ? [detail.initialTeamB[0], detail.initialTeamB[1]]
      : [detail.initialTeamB[0]]
  ) as [string] | [string, string];

  return {
    version: 1,
    kind: 'badminton_live',
    initialTeamA,
    initialTeamB,
    initialServerTeam: detail.initialServerTeam,
    sidesSwapped: detail.sidesSwapped,
    rallyHistory: [...detail.rallyHistory],
    startedAtMs: detail.startedAtMs,
    endedAtMs: detail.endedAtMs,
    revision: detail.revision,
  };
}

export function createInitialBadmintonLiveDetail(params: {
  teamA: readonly string[];
  teamB: readonly string[];
  initialServerTeam?: BadmintonTeamSide;
  sidesSwapped?: boolean;
  startedAtMs?: number | null;
}): BadmintonLiveScoreDetail {
  const { teamA, teamB } = params;
  if (
    (teamA.length !== 1 && teamA.length !== 2) ||
    teamB.length !== teamA.length
  ) {
    fail('teamA and teamB must both contain 1 player (singles) or 2 players (doubles).');
  }

  const allIds = new Set<string>();
  for (const id of [...teamA, ...teamB]) {
    if (typeof id !== 'string' || id.trim().length === 0) {
      fail('All player IDs must be non-empty strings.');
    }
    if (allIds.has(id)) {
      fail('Duplicate player ID found in initial team assignments.');
    }
    allIds.add(id);
  }

  const initialServerTeam = params.initialServerTeam ?? 'A';
  if (!isTeamSide(initialServerTeam)) {
    fail('initialServerTeam must be "A" or "B".', { field: 'initialServerTeam' });
  }

  const sidesSwapped = params.sidesSwapped ?? false;
  if (typeof sidesSwapped !== 'boolean') {
    fail('sidesSwapped must be a boolean.', { field: 'sidesSwapped' });
  }

  const startedAtMs = params.startedAtMs ?? null;
  if (startedAtMs !== null && !isNonNegativeSafeInt(startedAtMs)) {
    fail('startedAtMs must be null or a non-negative integer.', { field: 'startedAtMs' });
  }

  const initialTeamA = (teamA.length === 2 ? [teamA[0], teamA[1]] : [teamA[0]]) as
    | [string]
    | [string, string];
  const initialTeamB = (teamB.length === 2 ? [teamB[0], teamB[1]] : [teamB[0]]) as
    | [string]
    | [string, string];

  return {
    version: 1,
    kind: 'badminton_live',
    initialTeamA,
    initialTeamB,
    initialServerTeam,
    sidesSwapped,
    rallyHistory: [],
    startedAtMs,
    endedAtMs: null,
    revision: 0,
  };
}

export function replayBadmintonLiveState(
  detail: BadmintonLiveScoreDetail,
  ctx: BadmintonLiveReplayContext,
): BadmintonLiveState {
  let scoreA = 0;
  let scoreB = 0;
  let servingTeam: BadmintonTeamSide = detail.initialServerTeam;

  let teamAPositions: BadmintonLiveTeamPositions = {
    right: detail.initialTeamA[0],
    left: detail.initialTeamA[1] ?? null,
  };
  let teamBPositions: BadmintonLiveTeamPositions = {
    right: detail.initialTeamB[0],
    left: detail.initialTeamB[1] ?? null,
  };

  for (const winner of detail.rallyHistory) {
    if (winner === 'A') {
      scoreA += 1;
    } else {
      scoreB += 1;
    }

    if (ctx.format === 'doubles') {
      if (winner === servingTeam) {
        if (servingTeam === 'A') {
          teamAPositions = {
            right: teamAPositions.left,
            left: teamAPositions.right,
          };
        } else {
          teamBPositions = {
            right: teamBPositions.left,
            left: teamBPositions.right,
          };
        }
      } else {
        servingTeam = winner;
      }
    } else {
      // Singles: winner takes service; players reposition by serving score parity
      servingTeam = winner;
    }
  }

  const servingScore = servingTeam === 'A' ? scoreA : scoreB;
  const serviceCourt: BadmintonServiceCourt = servingScore % 2 === 0 ? 'right' : 'left';

  if (ctx.format === 'singles') {
    const pA = detail.initialTeamA[0];
    const pB = detail.initialTeamB[0];
    if (serviceCourt === 'right') {
      teamAPositions = { right: pA, left: null };
      teamBPositions = { right: pB, left: null };
    } else {
      teamAPositions = { right: null, left: pA };
      teamBPositions = { right: null, left: pB };
    }
  }

  const servingPositions = servingTeam === 'A' ? teamAPositions : teamBPositions;
  const receivingPositions = servingTeam === 'A' ? teamBPositions : teamAPositions;

  const serverPlayerId =
    (serviceCourt === 'right' ? servingPositions.right : servingPositions.left) ??
    (servingTeam === 'A' ? detail.initialTeamA[0] : detail.initialTeamB[0]);
  const receiverPlayerId =
    (serviceCourt === 'right' ? receivingPositions.right : receivingPositions.left) ??
    (servingTeam === 'A' ? detail.initialTeamB[0] : detail.initialTeamA[0]);

  const leftTeam: BadmintonTeamSide = detail.sidesSwapped ? 'B' : 'A';
  const rightTeam: BadmintonTeamSide = detail.sidesSwapped ? 'A' : 'B';

  let isTargetReached: boolean;
  if (ctx.scheduleMode === 'americano' || ctx.scheduleMode === 'mexicano') {
    isTargetReached = scoreA + scoreB >= ctx.targetScore;
  } else {
    const maxScore = Math.max(scoreA, scoreB);
    const cap = Math.min(99, ctx.targetScore === 21 ? 30 : ctx.targetScore);
    isTargetReached =
      (maxScore >= ctx.targetScore && Math.abs(scoreA - scoreB) >= 2) ||
      maxScore >= cap;
  }

  return {
    scoreA,
    scoreB,
    servingTeam,
    serviceCourt,
    serverPlayerId,
    receiverPlayerId,
    teamAPositions,
    teamBPositions,
    leftTeam,
    rightTeam,
    isTargetReached,
  };
}

export function appendRally(
  detail: BadmintonLiveScoreDetail,
  winner: BadmintonTeamSide,
  nowMs?: number,
): BadmintonLiveScoreDetail {
  if (!isTeamSide(winner)) {
    fail('winner must be "A" or "B".', { field: 'winner' });
  }
  if (detail.rallyHistory.length >= MAX_BADMINTON_RALLY_HISTORY) {
    fail(`rallyHistory cannot exceed ${MAX_BADMINTON_RALLY_HISTORY} rallies.`, {
      field: 'rallyHistory',
      maxRallies: MAX_BADMINTON_RALLY_HISTORY,
    });
  }
  const next = cloneDetail(detail);
  next.rallyHistory.push(winner);
  if (next.startedAtMs === null && nowMs !== undefined) {
    if (!isNonNegativeSafeInt(nowMs)) {
      fail('nowMs must be a non-negative integer.', { field: 'nowMs' });
    }
    next.startedAtMs = nowMs;
  }
  next.endedAtMs = null;
  return next;
}

export function undoLastRally(detail: BadmintonLiveScoreDetail): BadmintonLiveScoreDetail {
  const next = cloneDetail(detail);
  if (next.rallyHistory.length > 0) {
    next.rallyHistory.pop();
  }
  next.endedAtMs = null;
  return next;
}

export function swapInitialTeamOrder(
  detail: BadmintonLiveScoreDetail,
  team: BadmintonTeamSide,
): BadmintonLiveScoreDetail {
  if (!isTeamSide(team)) {
    fail('team must be "A" or "B".', { field: 'team' });
  }
  if (detail.rallyHistory.length > 0) {
    fail('Cannot swap initial team player order after rallies have been recorded.', {
      field: 'rallyHistory',
    });
  }
  const next = cloneDetail(detail);
  if (team === 'A') {
    if (next.initialTeamA.length !== 2) {
      fail('Cannot swap player order in singles format.', { field: 'initialTeamA' });
    }
    next.initialTeamA = [next.initialTeamA[1], next.initialTeamA[0]];
  } else {
    if (next.initialTeamB.length !== 2) {
      fail('Cannot swap player order in singles format.', { field: 'initialTeamB' });
    }
    next.initialTeamB = [next.initialTeamB[1], next.initialTeamB[0]];
  }
  return next;
}

export function toggleInitialServerTeam(
  detail: BadmintonLiveScoreDetail,
): BadmintonLiveScoreDetail {
  if (detail.rallyHistory.length > 0) {
    fail('Cannot change initialServerTeam after rallies have been recorded.', {
      field: 'rallyHistory',
    });
  }
  const next = cloneDetail(detail);
  next.initialServerTeam = next.initialServerTeam === 'A' ? 'B' : 'A';
  return next;
}

export function toggleSidesSwapped(detail: BadmintonLiveScoreDetail): BadmintonLiveScoreDetail {
  const next = cloneDetail(detail);
  next.sidesSwapped = !next.sidesSwapped;
  return next;
}

function validateInitialTeamArray(
  value: unknown,
  expectedIds: readonly string[],
  expectedLength: number,
  field: string,
): [string] | [string, string] {
  if (!Array.isArray(value)) {
    fail(`${field} must be an array of player IDs.`, { field });
  }
  if (value.length !== expectedLength) {
    fail(`${field} must contain exactly ${expectedLength} player ID(s).`, {
      field,
      expectedLength,
    });
  }

  const seen = new Set<string>();
  const normalized: string[] = [];
  for (let i = 0; i < value.length; i += 1) {
    const id = value[i];
    if (typeof id !== 'string' || id.trim().length === 0) {
      fail(`${field}[${i}] must be a non-empty string.`, { field: `${field}[${i}]` });
    }
    if (seen.has(id)) {
      fail(`${field} contains duplicate player ID "${id}".`, { field });
    }
    seen.add(id);
    normalized.push(id);
  }

  const expectedSet = new Set(expectedIds);
  if (expectedSet.size !== expectedLength || seen.size !== expectedSet.size) {
    fail(`${field} does not match assigned match players.`, { field });
  }
  for (const id of seen) {
    if (!expectedSet.has(id)) {
      fail(`${field} contains player ID "${id}" not assigned to this team.`, { field });
    }
  }

  return (
    normalized.length === 2 ? [normalized[0], normalized[1]] : [normalized[0]]
  ) as [string] | [string, string];
}

export function validateBadmintonLiveScoreDetail(
  input: unknown,
  matchContext: BadmintonLiveMatchValidationContext,
): BadmintonLiveScoreDetail {
  if (!isPlainObject(input)) {
    fail('detail must be a plain JSON object.', { field: 'detail' });
  }
  if (hasForbiddenProtoKey(input)) {
    fail('detail contains forbidden property name.', { field: 'detail' });
  }

  for (const key of Object.getOwnPropertyNames(input)) {
    if (!ALLOWED_DETAIL_KEYS.has(key)) {
      fail(`Unknown key "${key}" in badminton live detail.`, { field: `detail.${key}` });
    }
  }

  let serialized: string;
  try {
    serialized = JSON.stringify(input);
  } catch {
    fail('detail must be serializable JSON.', { field: 'detail' });
  }
  if (utf8ByteLength(serialized) > MAX_BADMINTON_LIVE_JSON_BYTES) {
    fail(`detail exceeds maximum size of ${MAX_BADMINTON_LIVE_JSON_BYTES} bytes.`, {
      field: 'detail',
      maxBytes: MAX_BADMINTON_LIVE_JSON_BYTES,
    });
  }

  if (input.version !== 1) {
    fail('detail.version must be 1.', { field: 'detail.version' });
  }
  if (input.kind !== 'badminton_live') {
    fail('detail.kind must be "badminton_live".', { field: 'detail.kind' });
  }

  const expectedLen = matchContext.format === 'doubles' ? 2 : 1;
  if (
    matchContext.teamA.length !== expectedLen ||
    matchContext.teamB.length !== expectedLen
  ) {
    fail('Match player assignments do not match session format.');
  }

  const initialTeamA = validateInitialTeamArray(
    input.initialTeamA,
    matchContext.teamA,
    expectedLen,
    'detail.initialTeamA',
  );
  const initialTeamB = validateInitialTeamArray(
    input.initialTeamB,
    matchContext.teamB,
    expectedLen,
    'detail.initialTeamB',
  );

  // Cross-team disjointness check
  const teamASet = new Set<string>(initialTeamA);
  for (const id of initialTeamB) {
    if (teamASet.has(id)) {
      fail('Player ID cannot appear on both initialTeamA and initialTeamB.', {
        field: 'detail.initialTeamB',
      });
    }
  }

  if (!isTeamSide(input.initialServerTeam)) {
    fail('detail.initialServerTeam must be "A" or "B".', {
      field: 'detail.initialServerTeam',
    });
  }

  if (typeof input.sidesSwapped !== 'boolean') {
    fail('detail.sidesSwapped must be a boolean.', { field: 'detail.sidesSwapped' });
  }

  if (!Array.isArray(input.rallyHistory)) {
    fail('detail.rallyHistory must be an array.', { field: 'detail.rallyHistory' });
  }
  if (input.rallyHistory.length > MAX_BADMINTON_RALLY_HISTORY) {
    fail(`detail.rallyHistory cannot exceed ${MAX_BADMINTON_RALLY_HISTORY} entries.`, {
      field: 'detail.rallyHistory',
      maxRallies: MAX_BADMINTON_RALLY_HISTORY,
    });
  }

  const rallyHistory: BadmintonTeamSide[] = [];
  for (let i = 0; i < input.rallyHistory.length; i += 1) {
    const entry = input.rallyHistory[i];
    if (!isTeamSide(entry)) {
      fail(`detail.rallyHistory[${i}] must be "A" or "B".`, {
        field: `detail.rallyHistory[${i}]`,
      });
    }
    rallyHistory.push(entry);
  }

  const startedAtMs = input.startedAtMs;
  if (startedAtMs !== null && !isNonNegativeSafeInt(startedAtMs)) {
    fail('detail.startedAtMs must be null or a non-negative integer.', {
      field: 'detail.startedAtMs',
    });
  }

  const endedAtMs = input.endedAtMs;
  if (endedAtMs !== null && !isNonNegativeSafeInt(endedAtMs)) {
    fail('detail.endedAtMs must be null or a non-negative integer.', {
      field: 'detail.endedAtMs',
    });
  }

  if (startedAtMs !== null && endedAtMs !== null && endedAtMs < startedAtMs) {
    fail('detail.endedAtMs must be greater than or equal to detail.startedAtMs.', {
      field: 'detail.endedAtMs',
    });
  }

  if (!isNonNegativeSafeInt(input.revision)) {
    fail('detail.revision must be a non-negative integer.', { field: 'detail.revision' });
  }

  const normalized: BadmintonLiveScoreDetail = {
    version: 1,
    kind: 'badminton_live',
    initialTeamA,
    initialTeamB,
    initialServerTeam: input.initialServerTeam,
    sidesSwapped: input.sidesSwapped,
    rallyHistory,
    startedAtMs,
    endedAtMs,
    revision: input.revision,
  };

  const canonicalSerialized = JSON.stringify(normalized);
  if (utf8ByteLength(canonicalSerialized) > MAX_BADMINTON_LIVE_JSON_BYTES) {
    fail(`detail exceeds maximum size of ${MAX_BADMINTON_LIVE_JSON_BYTES} bytes.`, {
      field: 'detail',
      maxBytes: MAX_BADMINTON_LIVE_JSON_BYTES,
    });
  }

  return normalized;
}
