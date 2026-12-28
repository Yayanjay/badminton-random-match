import { computeMatchOutcome } from '../scoring/padel-tourney.js';
import { getDefaultScoringConfig, validateScoringConfig } from '../sports.js';
import {
  AppError,
  type GeneratedMatch,
  type GeneratedRound,
  type HistoricalMatch,
  type HistoricalRound,
  type MatchmakingConfig,
  type MatchmakingPlayer,
  type PadelTournamentConfig,
  type RoundStatus,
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
    config.scheduleMode === 'americano' || config.scheduleMode === 'mexicano'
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

export interface CourtQueueRoundHistory {
  id: string;
  roundNumber: number;
  status: RoundStatus;
  matches: HistoricalMatch[];
  bench: string[];
}

export interface GenerateCourtMatchParams {
  sessionId: string;
  targetCourtNumber: number;
  nextRoundNumber: number;
  reshuffleNonce: number;
  players: readonly MatchmakingPlayer[];
  config: MatchmakingConfig;
  allRounds: readonly CourtQueueRoundHistory[];
  excludeRoundId?: string;
}

/**
 * Computes the set of session_player IDs currently locked on any non-completed
 * ('pending' or 'in_progress') court, optionally excluding one round (e.g.
 * when reshuffling or swapping a 'pending' court).
 */
export function computeBusyPlayerIds(
  rounds: readonly CourtQueueRoundHistory[],
  excludeRoundId?: string,
): Set<string> {
  const busy = new Set<string>();
  for (const round of rounds) {
    if (round.status === 'completed') continue;
    if (excludeRoundId !== undefined && round.id === excludeRoundId) continue;
    for (const match of round.matches) {
      for (const id of match.teamA) busy.add(id);
      for (const id of match.teamB) busy.add(id);
    }
  }
  return busy;
}

/**
 * Pure, deterministic single-court match generator for Per-Court Queue Mode
 * (ARCHITECTURE.md Section 11.4).
 */
export function generateCourtMatch(params: GenerateCourtMatchParams): GeneratedRound {
  const {
    sessionId,
    targetCourtNumber,
    nextRoundNumber,
    reshuffleNonce,
    players,
    config,
    allRounds,
    excludeRoundId,
  } = params;

  // 1. Compute busyPlayerIds from all other non-completed rounds
  const busyPlayerIds = computeBusyPlayerIds(allRounds, excludeRoundId);

  // 2. Compute freePool & capacity check
  const active = players
    .filter((p) => p.status === 'active')
    .sort((a, b) => a.id.localeCompare(b.id));
  const freePool = active.filter((p) => !busyPlayerIds.has(p.id));
  const slotsNeeded = config.format === 'singles' ? 2 : 4;

  if (freePool.length < slotsNeeded) {
    throw new AppError(
      400,
      'INSUFFICIENT_PLAYERS',
      'Not enough free players available for this court.',
      { required: slotsNeeded, active: freePool.length },
    );
  }

  // 3. Build history from prior rounds (excluding excludeRoundId when reshuffling)
  const relevantRounds = allRounds
    .filter((r) => excludeRoundId === undefined || r.id !== excludeRoundId)
    .sort((a, b) => a.roundNumber - b.roundNumber);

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

  let lastCompletedMatchOnCourt: HistoricalMatch | null = null;
  const lastCompletedMatchByPlayer = new Map<
    string,
    { roundNumber: number; match: HistoricalMatch }
  >();

  for (const round of relevantRounds) {
    for (const match of round.matches) {
      // Count all prior completed matches plus any currently active match
      for (const id of match.teamA) {
        actualGamesPlayed.set(id, (actualGamesPlayed.get(id) ?? 0) + 1);
      }
      for (const id of match.teamB) {
        actualGamesPlayed.set(id, (actualGamesPlayed.get(id) ?? 0) + 1);
      }

      if (round.status === 'completed') {
        if (match.courtNumber === targetCourtNumber) {
          lastCompletedMatchOnCourt = match;
        }

        if (match.teamA.length === 2) {
          const key = pairKey(match.teamA[0], match.teamA[1]);
          partnerCounts.set(key, (partnerCounts.get(key) ?? 0) + 1);
        }
        if (match.teamB.length === 2) {
          const key = pairKey(match.teamB[0], match.teamB[1]);
          partnerCounts.set(key, (partnerCounts.get(key) ?? 0) + 1);
        }

        for (const a of match.teamA) {
          lastCompletedMatchByPlayer.set(a, { roundNumber: round.roundNumber, match });
          for (const b of match.teamB) {
            const key = pairKey(a, b);
            opponentCounts.set(key, (opponentCounts.get(key) ?? 0) + 1);
          }
        }
        for (const b of match.teamB) {
          lastCompletedMatchByPlayer.set(b, { roundNumber: round.roundNumber, match });
        }
      }
    }
  }

  // Seed lastRoundPartners and lastRoundOpponents from each player's most recent completed match
  // and explicitly from targetCourtNumber's just-completed match (ensuring 0-bench partner remix).
  const seedRecentFromMatch = (match: HistoricalMatch) => {
    if (match.teamA.length === 2) {
      lastRoundPartners.add(pairKey(match.teamA[0], match.teamA[1]));
    }
    if (match.teamB.length === 2) {
      lastRoundPartners.add(pairKey(match.teamB[0], match.teamB[1]));
    }
    for (const a of match.teamA) {
      for (const b of match.teamB) {
        lastRoundOpponents.add(pairKey(a, b));
      }
    }
  };

  if (lastCompletedMatchOnCourt !== null) {
    seedRecentFromMatch(lastCompletedMatchOnCourt);
  }

  const seenRecentMatches = new Set<HistoricalMatch>();
  for (const p of freePool) {
    const entry = lastCompletedMatchByPlayer.get(p.id);
    if (!entry || seenRecentMatches.has(entry.match)) continue;
    seenRecentMatches.add(entry.match);
    const m = entry.match;
    if (
      m.teamA.length === 2 &&
      lastCompletedMatchByPlayer.get(m.teamA[0])?.match === m &&
      lastCompletedMatchByPlayer.get(m.teamA[1])?.match === m
    ) {
      lastRoundPartners.add(pairKey(m.teamA[0], m.teamA[1]));
    }
    if (
      m.teamB.length === 2 &&
      lastCompletedMatchByPlayer.get(m.teamB[0])?.match === m &&
      lastCompletedMatchByPlayer.get(m.teamB[1])?.match === m
    ) {
      lastRoundPartners.add(pairKey(m.teamB[0], m.teamB[1]));
    }
    for (const a of m.teamA) {
      for (const b of m.teamB) {
        if (
          lastCompletedMatchByPlayer.get(a)?.match === m &&
          lastCompletedMatchByPlayer.get(b)?.match === m
        ) {
          lastRoundOpponents.add(pairKey(a, b));
        }
      }
    }
  }

  const history: MatchmakingHistory = {
    actualGamesPlayed,
    consecutiveSitOuts,
    partnerCounts,
    lastRoundPartners,
    opponentCounts,
    lastRoundOpponents,
  };

  // justFinishedIds is empty when reshuffling a 'pending' court
  const justFinishedIds = new Set<string>();
  if (excludeRoundId === undefined && lastCompletedMatchOnCourt !== null) {
    for (const id of lastCompletedMatchOnCourt.teamA) justFinishedIds.add(id);
    for (const id of lastCompletedMatchOnCourt.teamB) justFinishedIds.add(id);
  }

  const currentFreeBenchIds = new Set<string>();
  for (const p of freePool) {
    if (!justFinishedIds.has(p.id)) {
      currentFreeBenchIds.add(p.id);
    }
  }

  const effectiveConfig: MatchmakingConfig =
    config.scheduleMode === 'americano' || config.scheduleMode === 'mexicano'
      ? { ...config, avoidRepeats: true, fairBenchRotation: true }
      : config;

  const seed = hashSeed(
    `${sessionId}:court:${targetCourtNumber}:r:${nextRoundNumber}:n:${reshuffleNonce}`,
  );
  const rand = mulberry32(seed);

  // 4. Select top slotsNeeded players from freePool
  let playing: MatchmakingPlayer[];
  let benchPlayers: MatchmakingPlayer[];

  if (effectiveConfig.fairBenchRotation) {
    const tieBreakers = new Map<string, number>();
    for (const p of freePool) {
      tieBreakers.set(p.id, rand());
    }

    const ranked = [...freePool].sort((a, b) => {
      const benchA = currentFreeBenchIds.has(a.id) ? 1 : 0;
      const benchB = currentFreeBenchIds.has(b.id) ? 1 : 0;
      if (benchA !== benchB) return benchB - benchA; // DESC: waiting bench & late joiners first

      const effA = (actualGamesPlayed.get(a.id) ?? 0) + a.joinPlayOffset;
      const effB = (actualGamesPlayed.get(b.id) ?? 0) + b.joinPlayOffset;
      if (effA !== effB) return effA - effB; // ASC

      return (tieBreakers.get(a.id) ?? 0) - (tieBreakers.get(b.id) ?? 0);
    });

    playing = ranked.slice(0, slotsNeeded);
    benchPlayers = ranked.slice(slotsNeeded);
  } else {
    const shuffled = shuffleInPlace([...freePool], rand);
    playing = shuffled.slice(0, slotsNeeded);
    benchPlayers = shuffled.slice(slotsNeeded);
  }

  // 5. Single-court penalty solver (K = 250 restarts + greedy pairwise refinement)
  let bestSlots = [...playing];
  let bestCost = scoreSingleCourt(bestSlots, 0, slotsNeeded, effectiveConfig, history);

  const candidate = [...playing];
  for (let restart = 0; restart < RESTART_COUNT; restart += 1) {
    shuffleInPlace(candidate, rand);
    const cost = scoreSingleCourt(candidate, 0, slotsNeeded, effectiveConfig, history);
    if (cost < bestCost) {
      bestCost = cost;
      bestSlots = [...candidate];
      if (bestCost === 0) break;
    }
  }

  if (bestCost > 0) {
    for (let pass = 0; pass < MAX_REFINEMENT_PASSES; pass += 1) {
      let improved = false;
      for (let i = 0; i < slotsNeeded - 1; i += 1) {
        for (let j = i + 1; j < slotsNeeded; j += 1) {
          // Skip no-op intra-team swap in doubles
          if (slotsNeeded === 4 && (i < 2) === (j < 2)) {
            continue;
          }

          const beforeCost = scoreSingleCourt(bestSlots, 0, slotsNeeded, effectiveConfig, history);

          const tmp = bestSlots[i];
          bestSlots[i] = bestSlots[j];
          bestSlots[j] = tmp;

          const afterCost = scoreSingleCourt(bestSlots, 0, slotsNeeded, effectiveConfig, history);

          if (afterCost < beforeCost) {
            bestCost = afterCost;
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

  const { teamA, teamB } = getCourtSlice(bestSlots, 0, slotsNeeded);
  const match: GeneratedMatch = {
    courtNumber: targetCourtNumber,
    teamA: teamA.map((p) => p.id),
    teamB: teamB.map((p) => p.id),
  };

  const playerMap = new Map<string, MatchmakingPlayer>();
  for (const p of players) {
    playerMap.set(p.id, p);
  }

  const warnings = evaluateCourtGenderWarnings(
    [match],
    playerMap,
    effectiveConfig.format,
    effectiveConfig.genderRule,
  );

  return {
    roundNumber: nextRoundNumber,
    reshuffleNonce,
    matches: [match],
    bench: benchPlayers.map((p) => p.id),
    warnings,
  };
}

interface MexicanoStanding {
  pointsFor: number;
  pointsAgainst: number;
  wins: number;
  draws: number;
  setsWon: number;
  setsLost: number;
  gamesWon: number;
  gamesLost: number;
}

function resolveTourneyConfig(config: MatchmakingConfig): PadelTournamentConfig {
  try {
    return validateScoringConfig('padel_tournament', config.scoringConfig);
  } catch {
    return getDefaultScoringConfig('padel_tournament');
  }
}

/**
 * Standings-driven Mexicano Doubles (2v2) round generator (ARCHITECTURE.md Section 14.6).
 * Round 1 (priorRounds.length === 0) delegates to generateNextRound for balanced/random initial draw.
 * Round 2+ applies fair bench rotation first, sorts courtPool by live session standings,
 * slices into groups of 4 per court, and pairs #1+#4 vs #2+#3 (with anti-repeat swap & odd-nonce flip).
 */
export function generateMexicanoRound(params: GenerateRoundParams): GeneratedRound {
  const { sessionId, roundNumber, reshuffleNonce, players, config, priorRounds } = params;

  if (priorRounds.length === 0) {
    return generateNextRound(params);
  }

  const active = players
    .filter((p) => p.status === 'active')
    .sort((a, b) => a.id.localeCompare(b.id));

  const activeCourts = Math.min(config.courtCount, Math.floor(active.length / 4));
  if (activeCourts === 0) {
    throw new AppError(
      400,
      'INSUFFICIENT_PLAYERS',
      'At least 4 active players are required for Mexicano Doubles.',
      { required: 4, active: active.length },
    );
  }

  const courtSlots = activeCourts * 4;
  const seed = hashSeed(`${sessionId}:${roundNumber}:${reshuffleNonce}`);
  const rand = mulberry32(seed);
  const history = buildHistory(active, priorRounds, roundNumber);

  // Step 1: Fair bench rotation first
  let courtPool: MatchmakingPlayer[];
  let benchPlayers: MatchmakingPlayer[];

  if (config.fairBenchRotation) {
    const benchTieBreakers = new Map<string, number>();
    for (const p of active) {
      benchTieBreakers.set(p.id, rand());
    }

    const ranked = [...active].sort((a, b) => {
      const sitA = history.consecutiveSitOuts.get(a.id) ?? 0;
      const sitB = history.consecutiveSitOuts.get(b.id) ?? 0;
      if (sitA !== sitB) return sitB - sitA; // DESC

      const effA = (history.actualGamesPlayed.get(a.id) ?? 0) + a.joinPlayOffset;
      const effB = (history.actualGamesPlayed.get(b.id) ?? 0) + b.joinPlayOffset;
      if (effA !== effB) return effA - effB; // ASC

      return (benchTieBreakers.get(a.id) ?? 0) - (benchTieBreakers.get(b.id) ?? 0);
    });

    courtPool = ranked.slice(0, courtSlots);
    benchPlayers = ranked.slice(courtSlots);
  } else {
    const shuffled = shuffleInPlace([...active], rand);
    courtPool = shuffled.slice(0, courtSlots);
    benchPlayers = shuffled.slice(courtSlots);
  }

  // Step 2: Build live standings from completed matches in priorRounds
  const standings = new Map<string, MexicanoStanding>();
  for (const p of active) {
    standings.set(p.id, {
      pointsFor: 0,
      pointsAgainst: 0,
      wins: 0,
      draws: 0,
      setsWon: 0,
      setsLost: 0,
      gamesWon: 0,
      gamesLost: 0,
    });
  }

  const isTournament = config.scoringMode === 'padel_tournament';
  const tourneyCfg = isTournament ? resolveTourneyConfig(config) : null;

  for (const round of priorRounds) {
    for (const match of round.matches) {
      const hasNumericScores =
        typeof match.teamAScore === 'number' && typeof match.teamBScore === 'number';
      const isCompleted =
        match.status === 'completed' || (match.status === undefined && hasNumericScores);
      if (!isCompleted) continue;

      if (isTournament && tourneyCfg) {
        let aWin = 0;
        let bWin = 0;
        let setsA = 0;
        let setsB = 0;
        let gamesA = 0;
        let gamesB = 0;

        if (match.scoreDetail) {
          const outcome = computeMatchOutcome(match.scoreDetail, tourneyCfg);
          if (!outcome.isComplete && match.status !== 'completed') continue;
          aWin = outcome.winner === 'A' ? 1 : 0;
          bWin = outcome.winner === 'B' ? 1 : 0;
          setsA = outcome.setsA;
          setsB = outcome.setsB;
          gamesA = outcome.gamesA;
          gamesB = outcome.gamesB;
        } else if (hasNumericScores) {
          const sA = match.teamAScore as number;
          const sB = match.teamBScore as number;
          aWin = sA > sB ? 1 : 0;
          bWin = sB > sA ? 1 : 0;
          if (tourneyCfg.matchFormat === 'best_of_3') {
            setsA = sA;
            setsB = sB;
            gamesA = sA;
            gamesB = sB;
          } else {
            setsA = aWin;
            setsB = bWin;
            gamesA = sA;
            gamesB = sB;
          }
        } else {
          continue;
        }

        for (const id of match.teamA) {
          const st = standings.get(id);
          if (!st) continue;
          st.wins += aWin;
          st.setsWon += setsA;
          st.setsLost += setsB;
          st.gamesWon += gamesA;
          st.gamesLost += gamesB;
        }
        for (const id of match.teamB) {
          const st = standings.get(id);
          if (!st) continue;
          st.wins += bWin;
          st.setsWon += setsB;
          st.setsLost += setsA;
          st.gamesWon += gamesB;
          st.gamesLost += gamesA;
        }
      } else {
        if (!hasNumericScores) continue;
        const sA = match.teamAScore as number;
        const sB = match.teamBScore as number;
        const aWin = sA > sB ? 1 : 0;
        const bWin = sB > sA ? 1 : 0;
        const isDraw = sA === sB ? 1 : 0;

        for (const id of match.teamA) {
          const st = standings.get(id);
          if (!st) continue;
          st.pointsFor += sA;
          st.pointsAgainst += sB;
          st.wins += aWin;
          st.draws += isDraw;
        }
        for (const id of match.teamB) {
          const st = standings.get(id);
          if (!st) continue;
          st.pointsFor += sB;
          st.pointsAgainst += sA;
          st.wins += bWin;
          st.draws += isDraw;
        }
      }
    }
  }

  const standingsTieBreakers = new Map<string, number>();
  for (const p of courtPool) {
    standingsTieBreakers.set(p.id, rand());
  }

  courtPool.sort((a, b) => {
    const stA = standings.get(a.id)!;
    const stB = standings.get(b.id)!;

    if (isTournament) {
      if (stB.wins !== stA.wins) return stB.wins - stA.wins;
      const setDiffA = stA.setsWon - stA.setsLost;
      const setDiffB = stB.setsWon - stB.setsLost;
      if (setDiffB !== setDiffA) return setDiffB - setDiffA;
      const gameDiffA = stA.gamesWon - stA.gamesLost;
      const gameDiffB = stB.gamesWon - stB.gamesLost;
      if (gameDiffB !== gameDiffA) return gameDiffB - gameDiffA;
      if (stB.gamesWon !== stA.gamesWon) return stB.gamesWon - stA.gamesWon;
    } else {
      if (stB.pointsFor !== stA.pointsFor) return stB.pointsFor - stA.pointsFor;
      const diffA = stA.pointsFor - stA.pointsAgainst;
      const diffB = stB.pointsFor - stB.pointsAgainst;
      if (diffB !== diffA) return diffB - diffA;
      if (stB.wins !== stA.wins) return stB.wins - stA.wins;
      if (stB.draws !== stA.draws) return stB.draws - stA.draws;
    }

    if (b.skillLevel !== a.skillLevel) return b.skillLevel - a.skillLevel;

    if (reshuffleNonce > 0) {
      return (standingsTieBreakers.get(a.id) ?? 0) - (standingsTieBreakers.get(b.id) ?? 0);
    }
    return a.id.localeCompare(b.id);
  });

  // Step 3: Slice into groups of 4 per court and pair #1+#4 vs #2+#3 (odd nonce flips starting choice)
  const countConsecutiveRepeats = (teamA: [string, string], teamB: [string, string]): number => {
    let repeats = 0;
    if (history.lastRoundPartners.has(pairKey(teamA[0], teamA[1]))) repeats += 1;
    if (history.lastRoundPartners.has(pairKey(teamB[0], teamB[1]))) repeats += 1;
    return repeats;
  };

  const matches: GeneratedMatch[] = [];
  for (let c = 0; c < activeCourts; c += 1) {
    const base = c * 4;
    const p0 = courtPool[base];
    const p1 = courtPool[base + 1];
    const p2 = courtPool[base + 2];
    const p3 = courtPool[base + 3];

    const canonical: { teamA: [string, string]; teamB: [string, string] } = {
      teamA: [p0.id, p3.id],
      teamB: [p1.id, p2.id],
    };
    const alternate: { teamA: [string, string]; teamB: [string, string] } = {
      teamA: [p0.id, p2.id],
      teamB: [p1.id, p3.id],
    };

    let chosen = reshuffleNonce % 2 === 1 ? alternate : canonical;
    const other = reshuffleNonce % 2 === 1 ? canonical : alternate;

    if (config.avoidRepeats) {
      const chosenRepeats = countConsecutiveRepeats(chosen.teamA, chosen.teamB);
      if (chosenRepeats > 0) {
        const otherRepeats = countConsecutiveRepeats(other.teamA, other.teamB);
        if (otherRepeats < chosenRepeats) {
          chosen = other;
        }
      }
    }

    matches.push({
      courtNumber: c + 1,
      teamA: [...chosen.teamA],
      teamB: [...chosen.teamB],
    });
  }

  const playerMap = new Map<string, MatchmakingPlayer>();
  for (const p of players) {
    playerMap.set(p.id, p);
  }

  const warnings = evaluateCourtGenderWarnings(
    matches,
    playerMap,
    'doubles',
    config.genderRule,
  );

  return {
    roundNumber,
    reshuffleNonce,
    matches,
    bench: benchPlayers.map((p) => p.id),
    warnings,
  };
}
