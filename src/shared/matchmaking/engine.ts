import {
  AppError,
  type GeneratedMatch,
  type GeneratedRound,
  type HistoricalRound,
  type MatchmakingConfig,
  type MatchmakingPlayer,
} from '../types.js';
import { hashSeed, mulberry32, shuffleInPlace } from './prng.js';
import {
  evaluateCourtGenderWarnings,
  isCourtGenderValid,
  pairKey,
  scoreCourt,
  type MatchmakingHistory,
} from './scoring.js';

const RESTART_COUNT = 250;
const MAX_REFINEMENT_PASSES = 3;

export function buildHistory(
  players: readonly MatchmakingPlayer[],
  priorRounds: readonly HistoricalRound[],
  targetRoundNumber: number,
): MatchmakingHistory {
  const actualGamesPlayed = new Map<string, number>();
  const consecutiveSitOuts = new Map<string, number>();
  const partnerCounts = new Map<string, number>();
  const lastRoundPartners = new Set<string>();
  const opponentCounts = new Map<string, number>();
  const lastRoundOpponents = new Set<string>();

  for (const p of players) {
    actualGamesPlayed.set(p.id, 0);
    consecutiveSitOuts.set(p.id, 0);
  }

  const sortedRounds = [...priorRounds].sort((a, b) => a.roundNumber - b.roundNumber);

  for (let idx = 0; idx < sortedRounds.length; idx += 1) {
    const round = sortedRounds[idx];
    const isLastRound = idx === sortedRounds.length - 1;

    for (const match of round.matches) {
      for (const id of match.teamA) {
        actualGamesPlayed.set(id, (actualGamesPlayed.get(id) ?? 0) + 1);
      }
      for (const id of match.teamB) {
        actualGamesPlayed.set(id, (actualGamesPlayed.get(id) ?? 0) + 1);
      }

      if (match.teamA.length === 2) {
        const key = pairKey(match.teamA[0], match.teamA[1]);
        partnerCounts.set(key, (partnerCounts.get(key) ?? 0) + 1);
        if (isLastRound) lastRoundPartners.add(key);
      }
      if (match.teamB.length === 2) {
        const key = pairKey(match.teamB[0], match.teamB[1]);
        partnerCounts.set(key, (partnerCounts.get(key) ?? 0) + 1);
        if (isLastRound) lastRoundPartners.add(key);
      }

      for (const a of match.teamA) {
        for (const b of match.teamB) {
          const key = pairKey(a, b);
          opponentCounts.set(key, (opponentCounts.get(key) ?? 0) + 1);
          if (isLastRound) lastRoundOpponents.add(key);
        }
      }
    }
  }

  // Compute consecutive immediately preceding sit-outs
  for (const p of players) {
    let streak = 0;
    for (let i = sortedRounds.length - 1; i >= 0; i -= 1) {
      if (sortedRounds[i].bench.includes(p.id)) {
        streak += 1;
      } else {
        break;
      }
    }

    // Spec 8.2: For a brand-new late joiner on their arrival round,
    // seed consecutiveSitOuts = 1 so they play immediately instead of waiting on the bench.
    const gamesPlayed = actualGamesPlayed.get(p.id) ?? 0;
    if (
      streak === 0 &&
      targetRoundNumber > 1 &&
      p.joinRound === targetRoundNumber &&
      gamesPlayed === 0
    ) {
      streak = 1;
    }

    consecutiveSitOuts.set(p.id, streak);
  }

  return {
    actualGamesPlayed,
    consecutiveSitOuts,
    partnerCounts,
    lastRoundPartners,
    opponentCounts,
    lastRoundOpponents,
  };
}

function getCourtSlice(
  slots: readonly MatchmakingPlayer[],
  courtIndex: number,
  slotsPerCourt: number,
): { teamA: MatchmakingPlayer[]; teamB: MatchmakingPlayer[] } {
  const base = courtIndex * slotsPerCourt;
  if (slotsPerCourt === 2) {
    return {
      teamA: [slots[base]],
      teamB: [slots[base + 1]],
    };
  }
  return {
    teamA: [slots[base], slots[base + 1]],
    teamB: [slots[base + 2], slots[base + 3]],
  };
}

function scoreSingleCourt(
  slots: readonly MatchmakingPlayer[],
  courtIndex: number,
  slotsPerCourt: number,
  config: MatchmakingConfig,
  history: MatchmakingHistory,
): number {
  const { teamA, teamB } = getCourtSlice(slots, courtIndex, slotsPerCourt);
  return scoreCourt(teamA, teamB, config, history);
}

function scorePartition(
  slots: readonly MatchmakingPlayer[],
  usableCourts: number,
  slotsPerCourt: number,
  config: MatchmakingConfig,
  history: MatchmakingHistory,
): number {
  let total = 0;
  for (let c = 0; c < usableCourts; c += 1) {
    total += scoreSingleCourt(slots, c, slotsPerCourt, config, history);
  }
  return total;
}

export interface GenerateRoundParams {
  sessionId: string;
  roundNumber: number;
  reshuffleNonce: number;
  players: readonly MatchmakingPlayer[];
  config: MatchmakingConfig;
  priorRounds: readonly HistoricalRound[];
}

export function generateNextRound(params: GenerateRoundParams): GeneratedRound {
  const { sessionId, roundNumber, reshuffleNonce, players, config, priorRounds } = params;

  const active = players
    .filter((p) => p.status === 'active')
    .sort((a, b) => a.id.localeCompare(b.id));

  const slotsPerCourt = config.format === 'singles' ? 2 : 4;
  const usableCourts = Math.min(config.courtCount, Math.floor(active.length / slotsPerCourt));

  if (usableCourts === 0) {
    throw new AppError(
      400,
      'INSUFFICIENT_PLAYERS',
      `At least ${slotsPerCourt} active players are required for ${
        config.format === 'doubles' ? 'Doubles' : 'Singles'
      }.`,
      { required: slotsPerCourt, active: active.length },
    );
  }

  const playingCount = usableCourts * slotsPerCourt;
  const effectiveConfig: MatchmakingConfig =
    config.scheduleMode === 'americano'
      ? { ...config, avoidRepeats: true, fairBenchRotation: true }
      : config;

  const seed = hashSeed(`${sessionId}:${roundNumber}:${reshuffleNonce}`);
  const rand = mulberry32(seed);
  const history = buildHistory(active, priorRounds, roundNumber);

  // 1. Select playing vs bench players
  let playing: MatchmakingPlayer[];
  let benchPlayers: MatchmakingPlayer[];

  if (effectiveConfig.fairBenchRotation) {
    const tieBreakers = new Map<string, number>();
    for (const p of active) {
      tieBreakers.set(p.id, rand());
    }

    const ranked = [...active].sort((a, b) => {
      const sitA = history.consecutiveSitOuts.get(a.id) ?? 0;
      const sitB = history.consecutiveSitOuts.get(b.id) ?? 0;
      if (sitA !== sitB) return sitB - sitA; // DESC

      const effA = (history.actualGamesPlayed.get(a.id) ?? 0) + a.joinPlayOffset;
      const effB = (history.actualGamesPlayed.get(b.id) ?? 0) + b.joinPlayOffset;
      if (effA !== effB) return effA - effB; // ASC

      return (tieBreakers.get(a.id) ?? 0) - (tieBreakers.get(b.id) ?? 0);
    });

    playing = ranked.slice(0, playingCount);
    benchPlayers = ranked.slice(playingCount);
  } else {
    const shuffled = shuffleInPlace([...active], rand);
    playing = shuffled.slice(0, playingCount);
    benchPlayers = shuffled.slice(playingCount);
  }

  // 2. Partition selected players across usableCourts via K=250 random restarts
  let bestSlots = [...playing];
  let bestCost = scorePartition(bestSlots, usableCourts, slotsPerCourt, effectiveConfig, history);

  const candidate = [...playing];
  for (let restart = 0; restart < RESTART_COUNT; restart += 1) {
    shuffleInPlace(candidate, rand);
    const cost = scorePartition(candidate, usableCourts, slotsPerCourt, effectiveConfig, history);
    if (cost < bestCost) {
      bestCost = cost;
      bestSlots = [...candidate];
      if (bestCost === 0) break;
    }
  }

  // 3. Fast greedy pairwise swap refinement on best candidate
  if (bestCost > 0) {
    for (let pass = 0; pass < MAX_REFINEMENT_PASSES; pass += 1) {
      let improved = false;
      for (let i = 0; i < playingCount - 1; i += 1) {
        const courtI = Math.floor(i / slotsPerCourt);
        for (let j = i + 1; j < playingCount; j += 1) {
          const courtJ = Math.floor(j / slotsPerCourt);

          // Skip no-op intra-team swap in doubles
          if (
            slotsPerCourt === 4 &&
            courtI === courtJ &&
            (i % 4 < 2) === (j % 4 < 2)
          ) {
            continue;
          }

          const beforeCost =
            courtI === courtJ
              ? scoreSingleCourt(bestSlots, courtI, slotsPerCourt, effectiveConfig, history)
              : scoreSingleCourt(bestSlots, courtI, slotsPerCourt, effectiveConfig, history) +
                scoreSingleCourt(bestSlots, courtJ, slotsPerCourt, effectiveConfig, history);

          const tmp = bestSlots[i];
          bestSlots[i] = bestSlots[j];
          bestSlots[j] = tmp;

          const afterCost =
            courtI === courtJ
              ? scoreSingleCourt(bestSlots, courtI, slotsPerCourt, effectiveConfig, history)
              : scoreSingleCourt(bestSlots, courtI, slotsPerCourt, effectiveConfig, history) +
                scoreSingleCourt(bestSlots, courtJ, slotsPerCourt, effectiveConfig, history);

          if (afterCost < beforeCost) {
            bestCost = bestCost - beforeCost + afterCost;
            improved = true;
          } else {
            bestSlots[j] = bestSlots[i];
            bestSlots[i] = tmp;
          }
        }
      }
      if (!improved || bestCost === 0) break;
    }
  }

  // 4. Build courts and place valid-gender courts before fallback courts
  const rawCourts: Array<{
    teamA: MatchmakingPlayer[];
    teamB: MatchmakingPlayer[];
    validGender: boolean;
  }> = [];

  for (let c = 0; c < usableCourts; c += 1) {
    const { teamA, teamB } = getCourtSlice(bestSlots, c, slotsPerCourt);
    const validGender = isCourtGenderValid(
      teamA,
      teamB,
      effectiveConfig.format,
      effectiveConfig.genderRule,
    );
    rawCourts.push({ teamA, teamB, validGender });
  }

  rawCourts.sort((a, b) => Number(b.validGender) - Number(a.validGender));

  const matches: GeneratedMatch[] = rawCourts.map((court, idx) => ({
    courtNumber: idx + 1,
    teamA: court.teamA.map((p) => p.id),
    teamB: court.teamB.map((p) => p.id),
  }));

  const playerMap = new Map<string, MatchmakingPlayer>();
  for (const p of players) {
    playerMap.set(p.id, p);
  }

  const warnings = evaluateCourtGenderWarnings(
    matches,
    playerMap,
    effectiveConfig.format,
    effectiveConfig.genderRule,
  );

  return {
    roundNumber,
    reshuffleNonce,
    matches,
    bench: benchPlayers.map((p) => p.id),
    warnings,
  };
}

export interface GenerateFullScheduleParams {
  sessionId: string;
  startRoundNumber: number;
  totalRounds: number;
  players: readonly MatchmakingPlayer[];
  config: MatchmakingConfig;
  priorRounds: readonly HistoricalRound[];
}

export function generateFullSchedule(params: GenerateFullScheduleParams): GeneratedRound[] {
  const { sessionId, startRoundNumber, totalRounds, players, config, priorRounds } = params;
  const generated: GeneratedRound[] = [];
  const runningHistory: HistoricalRound[] = [...priorRounds];

  for (let roundNumber = startRoundNumber; roundNumber <= totalRounds; roundNumber += 1) {
    const round = generateNextRound({
      sessionId,
      roundNumber,
      reshuffleNonce: 0,
      players,
      config,
      priorRounds: runningHistory,
    });
    generated.push(round);
    runningHistory.push({
      roundNumber: round.roundNumber,
      matches: round.matches,
      bench: round.bench,
    });
  }

  return generated;
}
