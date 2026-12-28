import { hasForbiddenProtoKey, isPlainObject, utf8ByteLength } from '../sports.js';
import {
  AppError,
  type PadelPointDisplay,
  type PadelTournamentConfig,
  type QuickSetInput,
  type TournamentGameState,
  type TournamentScoreDetail,
  type TournamentSetScore,
} from '../types.js';

export const MAX_POINT_HISTORY = 300;
export const MAX_SCORE_DETAIL_BYTES = 8192;

const TOP_LEVEL_KEYS = new Set<string>([
  'version',
  'entryMode',
  'sets',
  'currentGame',
  'isComplete',
  'winner',
  'pointHistory',
]);

const SET_SCORE_KEYS = new Set<string>([
  'setNumber',
  'gamesA',
  'gamesB',
  'tiebreakA',
  'tiebreakB',
  'isSuperTiebreak',
  'isComplete',
  'winner',
]);

const QUICK_SET_KEYS = new Set<string>([
  'gamesA',
  'gamesB',
  'tiebreakA',
  'tiebreakB',
  'isSuperTiebreak',
]);

const GAME_STATE_KEYS = new Set<string>([
  'isTiebreak',
  'isSuperTiebreak',
  'pointsA',
  'pointsB',
  'displayA',
  'displayB',
]);

export interface TournamentMatchOutcome {
  isComplete: boolean;
  winner: 'A' | 'B' | null;
  summaryScoreA: number;
  summaryScoreB: number;
  setsA: number;
  setsB: number;
  gamesA: number;
  gamesB: number;
}

function fail(message: string, details?: Record<string, unknown>): never {
  throw new AppError(400, 'VALIDATION_ERROR', message, details);
}

function isIntInRange(v: unknown, min: number, max: number): v is number {
  return typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max;
}

function getFormatRules(config: PadelTournamentConfig): {
  setsToWin: number;
  targetGames: number;
  tiebreakAt: number;
} {
  switch (config.matchFormat) {
    case 'short_set':
      return { setsToWin: 1, targetGames: 4, tiebreakAt: 4 };
    case 'best_of_3':
      return { setsToWin: 2, targetGames: 6, tiebreakAt: 6 };
    case 'one_set':
    default:
      return { setsToWin: 1, targetGames: 6, tiebreakAt: 6 };
  }
}

function makeRegularGame(): TournamentGameState {
  return {
    isTiebreak: false,
    isSuperTiebreak: false,
    pointsA: 0,
    pointsB: 0,
    displayA: '0',
    displayB: '0',
  };
}

function makeTiebreakGame(isSuperTiebreak: boolean): TournamentGameState {
  return {
    isTiebreak: true,
    isSuperTiebreak,
    pointsA: 0,
    pointsB: 0,
    displayA: '0',
    displayB: '0',
  };
}

function makeEmptySet(setNumber: 1 | 2 | 3, isSuperTiebreak: boolean): TournamentSetScore {
  return {
    setNumber,
    gamesA: 0,
    gamesB: 0,
    tiebreakA: null,
    tiebreakB: null,
    isSuperTiebreak,
    isComplete: false,
    winner: null,
  };
}

function regularPointLabel(pts: number): PadelPointDisplay {
  if (pts <= 0) return '0';
  if (pts === 1) return '15';
  if (pts === 2) return '30';
  return '40';
}

function formatRegularGameDisplay(
  pointsA: number,
  pointsB: number,
): { displayA: PadelPointDisplay; displayB: PadelPointDisplay } {
  if (pointsA >= 3 && pointsB >= 3) {
    if (pointsA === pointsB) {
      return { displayA: '40', displayB: '40' };
    }
    if (pointsA > pointsB) {
      return { displayA: 'AD', displayB: '40' };
    }
    return { displayA: '40', displayB: 'AD' };
  }
  return {
    displayA: regularPointLabel(pointsA),
    displayB: regularPointLabel(pointsB),
  };
}

function cloneState(state: TournamentScoreDetail): TournamentScoreDetail {
  return {
    version: 1,
    entryMode: state.entryMode,
    sets: state.sets.map((s) => ({ ...s })),
    currentGame: state.currentGame ? { ...state.currentGame } : null,
    isComplete: state.isComplete,
    winner: state.winner,
    ...(state.pointHistory !== undefined ? { pointHistory: [...state.pointHistory] } : {}),
  };
}

export function createInitialTournamentScore(
  _config: PadelTournamentConfig,
): TournamentScoreDetail {
  return {
    version: 1,
    entryMode: 'live',
    sets: [makeEmptySet(1, false)],
    currentGame: makeRegularGame(),
    isComplete: false,
    winner: null,
    pointHistory: [],
  };
}

export function applyPoint(
  state: TournamentScoreDetail,
  config: PadelTournamentConfig,
  side: 'A' | 'B',
): TournamentScoreDetail {
  if (side !== 'A' && side !== 'B') {
    fail('side must be "A" or "B".', { field: 'side' });
  }
  if (state.isComplete) {
    fail('Cannot apply point to a completed match.');
  }
  if (!state.currentGame) {
    fail('Cannot apply point when currentGame is null.');
  }
  const existingHistory = state.pointHistory ?? [];
  if (existingHistory.length >= MAX_POINT_HISTORY) {
    fail(`Point history cannot exceed ${MAX_POINT_HISTORY} entries.`, {
      maxPoints: MAX_POINT_HISTORY,
    });
  }

  const next = cloneState(state);
  const history = next.pointHistory ?? [];
  history.push(side);
  next.pointHistory = history;

  const currentSet = next.sets[next.sets.length - 1];
  if (!currentSet || currentSet.isComplete) {
    fail('No active set available to apply point.');
  }

  const game = next.currentGame!;
  const rules = getFormatRules(config);

  if (side === 'A') {
    game.pointsA += 1;
  } else {
    game.pointsB += 1;
  }

  const advanceAfterSetComplete = (setWinner: 'A' | 'B') => {
    currentSet.isComplete = true;
    currentSet.winner = setWinner;

    let setsA = 0;
    let setsB = 0;
    for (const s of next.sets) {
      if (s.isComplete && s.winner === 'A') setsA += 1;
      if (s.isComplete && s.winner === 'B') setsB += 1;
    }

    if (setsA >= rules.setsToWin || setsB >= rules.setsToWin) {
      next.isComplete = true;
      next.winner = setsA >= rules.setsToWin ? 'A' : 'B';
      next.currentGame = null;
      return;
    }

    const nextSetNum = (next.sets.length + 1) as 1 | 2 | 3;
    const isSuperTb =
      config.matchFormat === 'best_of_3' && nextSetNum === 3 && config.superTiebreakSet3;
    next.sets.push(makeEmptySet(nextSetNum, isSuperTb));
    next.currentGame = isSuperTb ? makeTiebreakGame(true) : makeRegularGame();
  };

  if (game.isTiebreak) {
    const target = game.isSuperTiebreak ? 10 : 7;
    const leadA = game.pointsA - game.pointsB;
    const leadB = game.pointsB - game.pointsA;

    if (game.pointsA >= target && leadA >= 2) {
      currentSet.tiebreakA = game.pointsA;
      currentSet.tiebreakB = game.pointsB;
      if (game.isSuperTiebreak) {
        currentSet.gamesA = 1;
        currentSet.gamesB = 0;
        currentSet.isSuperTiebreak = true;
      } else {
        currentSet.gamesA += 1;
      }
      advanceAfterSetComplete('A');
    } else if (game.pointsB >= target && leadB >= 2) {
      currentSet.tiebreakA = game.pointsA;
      currentSet.tiebreakB = game.pointsB;
      if (game.isSuperTiebreak) {
        currentSet.gamesA = 0;
        currentSet.gamesB = 1;
        currentSet.isSuperTiebreak = true;
      } else {
        currentSet.gamesB += 1;
      }
      advanceAfterSetComplete('B');
    } else {
      game.displayA = String(game.pointsA);
      game.displayB = String(game.pointsB);
    }

    return next;
  }

  // Regular game
  let gameWinner: 'A' | 'B' | null = null;
  if (config.deuceRule === 'golden_point') {
    if (game.pointsA >= 4) gameWinner = 'A';
    else if (game.pointsB >= 4) gameWinner = 'B';
  } else {
    if (game.pointsA >= 4 && game.pointsA - game.pointsB >= 2) gameWinner = 'A';
    else if (game.pointsB >= 4 && game.pointsB - game.pointsA >= 2) gameWinner = 'B';
  }

  if (!gameWinner) {
    const disp = formatRegularGameDisplay(game.pointsA, game.pointsB);
    game.displayA = disp.displayA;
    game.displayB = disp.displayB;
    return next;
  }

  if (gameWinner === 'A') {
    currentSet.gamesA += 1;
  } else {
    currentSet.gamesB += 1;
  }

  // Check if set won without tiebreak
  if (
    currentSet.gamesA >= rules.targetGames &&
    currentSet.gamesA - currentSet.gamesB >= 2
  ) {
    advanceAfterSetComplete('A');
  } else if (
    currentSet.gamesB >= rules.targetGames &&
    currentSet.gamesB - currentSet.gamesA >= 2
  ) {
    advanceAfterSetComplete('B');
  } else if (
    currentSet.gamesA === rules.tiebreakAt &&
    currentSet.gamesB === rules.tiebreakAt
  ) {
    next.currentGame = makeTiebreakGame(false);
  } else {
    next.currentGame = makeRegularGame();
  }

  return next;
}

export function undoPoint(
  state: TournamentScoreDetail,
  config: PadelTournamentConfig,
): TournamentScoreDetail {
  const history = state.pointHistory ?? [];
  let replay = createInitialTournamentScore(config);
  if (history.length <= 1) {
    return replay;
  }
  const targetLen = history.length - 1;
  for (let i = 0; i < targetLen; i += 1) {
    replay = applyPoint(replay, config, history[i]);
  }
  return replay;
}

function validateAllowedKeys(
  obj: Record<string, unknown>,
  allowed: ReadonlySet<string>,
  ctx: string,
): void {
  if (hasForbiddenProtoKey(obj)) {
    fail(`${ctx} contains forbidden property name.`);
  }
  for (const key of Object.getOwnPropertyNames(obj)) {
    if (!allowed.has(key)) {
      fail(`Unknown key "${key}" in ${ctx}.`, { field: `${ctx}.${key}` });
    }
  }
}

function validateStandardQuickSet(
  raw: QuickSetInput,
  setNumber: 1 | 2 | 3,
  targetGames: number,
  ctx: string,
): TournamentSetScore {
  if (raw.isSuperTiebreak === true) {
    fail(`${ctx}.isSuperTiebreak cannot be true for a standard set.`, {
      field: `${ctx}.isSuperTiebreak`,
    });
  }
  if (raw.isSuperTiebreak !== undefined && typeof raw.isSuperTiebreak !== 'boolean') {
    fail(`${ctx}.isSuperTiebreak must be a boolean.`, { field: `${ctx}.isSuperTiebreak` });
  }

  if (!isIntInRange(raw.gamesA, 0, 7) || !isIntInRange(raw.gamesB, 0, 7)) {
    fail(`${ctx}.gamesA and gamesB must be integers between 0 and 7.`, { field: ctx });
  }

  const gA = raw.gamesA;
  const gB = raw.gamesB;
  const hi = Math.max(gA, gB);
  const lo = Math.min(gA, gB);

  const isRegularWin =
    (hi === targetGames && lo <= targetGames - 2) ||
    (hi === targetGames + 1 && lo === targetGames - 1);
  const isTiebreakWin = hi === targetGames + 1 && lo === targetGames;

  if (!isRegularWin && !isTiebreakWin) {
    fail(`${ctx} has invalid set score ${gA}-${gB} for targetGames=${targetGames}.`, {
      field: ctx,
      gamesA: gA,
      gamesB: gB,
    });
  }

  const winner: 'A' | 'B' = gA > gB ? 'A' : 'B';

  const hasTbA = raw.tiebreakA !== undefined && raw.tiebreakA !== null;
  const hasTbB = raw.tiebreakB !== undefined && raw.tiebreakB !== null;

  if (!isTiebreakWin) {
    if (hasTbA || hasTbB) {
      fail(`${ctx} tiebreak scores are only allowed for tiebreak sets.`, { field: ctx });
    }
    return {
      setNumber,
      gamesA: gA,
      gamesB: gB,
      tiebreakA: null,
      tiebreakB: null,
      isSuperTiebreak: false,
      isComplete: true,
      winner,
    };
  }

  if (!hasTbA && !hasTbB) {
    return {
      setNumber,
      gamesA: gA,
      gamesB: gB,
      tiebreakA: null,
      tiebreakB: null,
      isSuperTiebreak: false,
      isComplete: true,
      winner,
    };
  }

  if (!hasTbA || !hasTbB) {
    fail(`${ctx} must provide both tiebreakA and tiebreakB or omit both.`, { field: ctx });
  }

  if (!isIntInRange(raw.tiebreakA, 0, 99) || !isIntInRange(raw.tiebreakB, 0, 99)) {
    fail(`${ctx} tiebreak scores must be integers between 0 and 99.`, { field: ctx });
  }

  const tbA = raw.tiebreakA;
  const tbB = raw.tiebreakB;
  const tbHi = Math.max(tbA, tbB);
  const tbLo = Math.min(tbA, tbB);
  if (tbHi < 7 || tbHi - tbLo < 2) {
    fail(`${ctx} tiebreak must reach at least 7 with a 2-point lead.`, { field: ctx });
  }
  const tbWinner: 'A' | 'B' = tbA > tbB ? 'A' : 'B';
  if (tbWinner !== winner) {
    fail(`${ctx} tiebreak winner must match set winner.`, { field: ctx });
  }

  return {
    setNumber,
    gamesA: gA,
    gamesB: gB,
    tiebreakA: tbA,
    tiebreakB: tbB,
    isSuperTiebreak: false,
    isComplete: true,
    winner,
  };
}

function validateSuperTiebreakQuickSet(
  raw: QuickSetInput,
  ctx: string,
): TournamentSetScore {
  if (raw.isSuperTiebreak !== undefined && raw.isSuperTiebreak !== true) {
    fail(`${ctx}.isSuperTiebreak must be true for a super tiebreak Set 3.`, {
      field: `${ctx}.isSuperTiebreak`,
    });
  }
  if (!isIntInRange(raw.gamesA, 0, 7) || !isIntInRange(raw.gamesB, 0, 7)) {
    fail(`${ctx}.gamesA and gamesB must be integers between 0 and 7.`, { field: ctx });
  }
  if (!isIntInRange(raw.tiebreakA, 0, 99) || !isIntInRange(raw.tiebreakB, 0, 99)) {
    fail(`${ctx} super tiebreak requires integer tiebreakA and tiebreakB between 0 and 99.`, {
      field: ctx,
    });
  }

  const tbA = raw.tiebreakA;
  const tbB = raw.tiebreakB;
  const tbHi = Math.max(tbA, tbB);
  const tbLo = Math.min(tbA, tbB);
  if (tbHi < 10 || tbHi - tbLo < 2) {
    fail(`${ctx} super tiebreak must reach at least 10 with a 2-point lead.`, { field: ctx });
  }
  const winner: 'A' | 'B' = tbA > tbB ? 'A' : 'B';

  // Reject contradictory non-zero gamesA/gamesB if provided
  if (raw.gamesA !== raw.gamesB) {
    const gamesWinner: 'A' | 'B' = raw.gamesA > raw.gamesB ? 'A' : 'B';
    if (gamesWinner !== winner) {
      fail(`${ctx} gamesA/gamesB contradict super tiebreak winner.`, { field: ctx });
    }
  }

  return {
    setNumber: 3,
    gamesA: winner === 'A' ? 1 : 0,
    gamesB: winner === 'B' ? 1 : 0,
    tiebreakA: tbA,
    tiebreakB: tbB,
    isSuperTiebreak: true,
    isComplete: true,
    winner,
  };
}

export function parseQuickSetScores(
  sets: QuickSetInput[],
  config: PadelTournamentConfig,
): TournamentScoreDetail {
  if (!Array.isArray(sets) || sets.length < 1 || sets.length > 3) {
    fail('quickSets must be an array of 1 to 3 set scores.', { field: 'quickSets' });
  }

  for (let i = 0; i < sets.length; i += 1) {
    const item: unknown = sets[i];
    if (!isPlainObject(item)) {
      fail(`quickSets[${i}] must be a plain object.`, { field: `quickSets[${i}]` });
    }
    validateAllowedKeys(item, QUICK_SET_KEYS, `quickSets[${i}]`);
  }

  const normalizedSets: TournamentSetScore[] = [];

  if (config.matchFormat === 'one_set') {
    if (sets.length !== 1) {
      fail('one_set format requires exactly 1 set.', { field: 'quickSets' });
    }
    normalizedSets.push(validateStandardQuickSet(sets[0], 1, 6, 'quickSets[0]'));
  } else if (config.matchFormat === 'short_set') {
    if (sets.length !== 1) {
      fail('short_set format requires exactly 1 set.', { field: 'quickSets' });
    }
    normalizedSets.push(validateStandardQuickSet(sets[0], 1, 4, 'quickSets[0]'));
  } else {
    // best_of_3
    if (sets.length !== 2 && sets.length !== 3) {
      fail('best_of_3 format requires 2 sets (2-0) or 3 sets (2-1).', { field: 'quickSets' });
    }
    const s1 = validateStandardQuickSet(sets[0], 1, 6, 'quickSets[0]');
    const s2 = validateStandardQuickSet(sets[1], 2, 6, 'quickSets[1]');
    normalizedSets.push(s1, s2);

    if (s1.winner === s2.winner) {
      if (sets.length !== 2) {
        fail('Set 3 is forbidden when a team already won 2-0 in best_of_3.', {
          field: 'quickSets',
        });
      }
    } else {
      if (sets.length !== 3) {
        fail('Set 3 is required when best_of_3 is tied 1-1 after Set 2.', {
          field: 'quickSets',
        });
      }
      const s3 = config.superTiebreakSet3
        ? validateSuperTiebreakQuickSet(sets[2], 'quickSets[2]')
        : validateStandardQuickSet(sets[2], 3, 6, 'quickSets[2]');
      normalizedSets.push(s3);
    }
  }

  let setsA = 0;
  let setsB = 0;
  for (const s of normalizedSets) {
    if (s.winner === 'A') setsA += 1;
    else if (s.winner === 'B') setsB += 1;
  }

  const winner: 'A' | 'B' = setsA > setsB ? 'A' : 'B';

  return {
    version: 1,
    entryMode: 'quick',
    sets: normalizedSets,
    currentGame: null,
    isComplete: true,
    winner,
  };
}

function setsEqual(a: TournamentSetScore, b: TournamentSetScore): boolean {
  return (
    a.setNumber === b.setNumber &&
    a.gamesA === b.gamesA &&
    a.gamesB === b.gamesB &&
    a.tiebreakA === b.tiebreakA &&
    a.tiebreakB === b.tiebreakB &&
    a.isSuperTiebreak === b.isSuperTiebreak &&
    a.isComplete === b.isComplete &&
    a.winner === b.winner
  );
}

function gameStateEqual(a: TournamentGameState, b: TournamentGameState): boolean {
  return (
    a.isTiebreak === b.isTiebreak &&
    a.isSuperTiebreak === b.isSuperTiebreak &&
    a.pointsA === b.pointsA &&
    a.pointsB === b.pointsB &&
    a.displayA === b.displayA &&
    a.displayB === b.displayB
  );
}

export function validateTournamentScoreDetail(
  raw: unknown,
  config: PadelTournamentConfig,
): TournamentScoreDetail {
  if (!isPlainObject(raw)) {
    fail('scoreDetail must be a plain JSON object.', { field: 'scoreDetail' });
  }
  validateAllowedKeys(raw, TOP_LEVEL_KEYS, 'scoreDetail');

  let serialized: string;
  try {
    serialized = JSON.stringify(raw);
  } catch {
    fail('scoreDetail must be serializable JSON.', { field: 'scoreDetail' });
  }
  if (utf8ByteLength(serialized) > MAX_SCORE_DETAIL_BYTES) {
    fail(`scoreDetail exceeds maximum size of ${MAX_SCORE_DETAIL_BYTES} bytes.`, {
      field: 'scoreDetail',
      maxBytes: MAX_SCORE_DETAIL_BYTES,
    });
  }

  if (raw.version !== 1) {
    fail('scoreDetail.version must be 1.', { field: 'scoreDetail.version' });
  }

  if (raw.entryMode !== 'live' && raw.entryMode !== 'quick') {
    fail('scoreDetail.entryMode must be "live" or "quick".', { field: 'scoreDetail.entryMode' });
  }

  if (!Array.isArray(raw.sets) || raw.sets.length < 1 || raw.sets.length > 3) {
    fail('scoreDetail.sets must be an array of 1 to 3 sets.', { field: 'scoreDetail.sets' });
  }

  for (let i = 0; i < raw.sets.length; i += 1) {
    const s = raw.sets[i];
    if (!isPlainObject(s)) {
      fail(`scoreDetail.sets[${i}] must be a plain object.`, {
        field: `scoreDetail.sets[${i}]`,
      });
    }
    validateAllowedKeys(s, SET_SCORE_KEYS, `scoreDetail.sets[${i}]`);
  }

  if (raw.entryMode === 'quick') {
    if (raw.pointHistory !== undefined) {
      fail('scoreDetail.pointHistory is not allowed in quick entryMode.', {
        field: 'scoreDetail.pointHistory',
      });
    }
    if (raw.currentGame !== null) {
      fail('scoreDetail.currentGame must be null in quick entryMode.', {
        field: 'scoreDetail.currentGame',
      });
    }
    if (raw.isComplete !== true) {
      fail('scoreDetail.isComplete must be true in quick entryMode.', {
        field: 'scoreDetail.isComplete',
      });
    }

    const quickInputs: QuickSetInput[] = raw.sets.map((s) => {
      const obj = s as Record<string, unknown>;
      return {
        gamesA: obj.gamesA as number,
        gamesB: obj.gamesB as number,
        tiebreakA: obj.tiebreakA as number | null | undefined,
        tiebreakB: obj.tiebreakB as number | null | undefined,
        isSuperTiebreak: obj.isSuperTiebreak as boolean | undefined,
      };
    });

    const canonical = parseQuickSetScores(quickInputs, config);

    if (raw.winner !== canonical.winner) {
      fail('scoreDetail.winner does not match computed quick-set winner.', {
        field: 'scoreDetail.winner',
      });
    }
    for (let i = 0; i < canonical.sets.length; i += 1) {
      const incoming = raw.sets[i] as unknown as TournamentSetScore;
      if (!setsEqual(incoming, canonical.sets[i])) {
        fail(`scoreDetail.sets[${i}] does not match canonical quick-set state.`, {
          field: `scoreDetail.sets[${i}]`,
        });
      }
    }

    return canonical;
  }

  // entryMode === 'live'
  if (!Array.isArray(raw.pointHistory)) {
    fail('scoreDetail.pointHistory must be an array in live entryMode.', {
      field: 'scoreDetail.pointHistory',
    });
  }
  if (raw.pointHistory.length > MAX_POINT_HISTORY) {
    fail(`scoreDetail.pointHistory cannot exceed ${MAX_POINT_HISTORY} entries.`, {
      field: 'scoreDetail.pointHistory',
      maxPoints: MAX_POINT_HISTORY,
    });
  }

  const history: Array<'A' | 'B'> = [];
  for (let i = 0; i < raw.pointHistory.length; i += 1) {
    const pt = raw.pointHistory[i];
    if (pt !== 'A' && pt !== 'B') {
      fail(`scoreDetail.pointHistory[${i}] must be "A" or "B".`, {
        field: `scoreDetail.pointHistory[${i}]`,
      });
    }
    history.push(pt);
  }

  // Replay server-side from initial state
  let canonical = createInitialTournamentScore(config);
  for (const pt of history) {
    canonical = applyPoint(canonical, config, pt);
  }

  // Verify all derived fields match canonical replay (reject tampered/inconsistent state)
  if (raw.isComplete !== canonical.isComplete) {
    fail('scoreDetail.isComplete does not match canonical replay of pointHistory.', {
      field: 'scoreDetail.isComplete',
    });
  }
  if (raw.winner !== canonical.winner) {
    fail('scoreDetail.winner does not match canonical replay of pointHistory.', {
      field: 'scoreDetail.winner',
    });
  }
  if (raw.sets.length !== canonical.sets.length) {
    fail('scoreDetail.sets length does not match canonical replay of pointHistory.', {
      field: 'scoreDetail.sets',
    });
  }
  for (let i = 0; i < canonical.sets.length; i += 1) {
    const incoming = raw.sets[i] as unknown as TournamentSetScore;
    if (!setsEqual(incoming, canonical.sets[i])) {
      fail(`scoreDetail.sets[${i}] does not match canonical replay of pointHistory.`, {
        field: `scoreDetail.sets[${i}]`,
      });
    }
  }

  if (canonical.currentGame === null) {
    if (raw.currentGame !== null) {
      fail('scoreDetail.currentGame must be null when match is complete.', {
        field: 'scoreDetail.currentGame',
      });
    }
  } else {
    if (!isPlainObject(raw.currentGame)) {
      fail('scoreDetail.currentGame must be a plain object when match is in progress.', {
        field: 'scoreDetail.currentGame',
      });
    }
    validateAllowedKeys(raw.currentGame, GAME_STATE_KEYS, 'scoreDetail.currentGame');
    if (
      !gameStateEqual(
        raw.currentGame as unknown as TournamentGameState,
        canonical.currentGame,
      )
    ) {
      fail('scoreDetail.currentGame does not match canonical replay of pointHistory.', {
        field: 'scoreDetail.currentGame',
      });
    }
  }

  return canonical;
}

export function computeMatchOutcome(
  detail: TournamentScoreDetail,
  config: PadelTournamentConfig,
): TournamentMatchOutcome {
  let setsA = 0;
  let setsB = 0;
  let gamesA = 0;
  let gamesB = 0;

  for (const s of detail.sets) {
    gamesA += s.gamesA;
    gamesB += s.gamesB;
    if (s.isComplete) {
      if (s.winner === 'A') setsA += 1;
      else if (s.winner === 'B') setsB += 1;
    }
  }

  const { setsToWin } = getFormatRules(config);
  const isComplete = detail.isComplete && (setsA >= setsToWin || setsB >= setsToWin);
  const winner: 'A' | 'B' | null = isComplete ? (setsA > setsB ? 'A' : 'B') : null;

  const summaryScoreA =
    config.matchFormat === 'best_of_3' ? setsA : (detail.sets[0]?.gamesA ?? 0);
  const summaryScoreB =
    config.matchFormat === 'best_of_3' ? setsB : (detail.sets[0]?.gamesB ?? 0);

  return {
    isComplete,
    winner,
    summaryScoreA,
    summaryScoreB,
    setsA,
    setsB,
    gamesA,
    gamesB,
  };
}
