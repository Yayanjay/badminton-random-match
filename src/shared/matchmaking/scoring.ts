import type {
  GenderRule,
  GeneratedMatch,
  MatchmakingConfig,
  MatchmakingPlayer,
  RoundWarning,
  SessionFormat,
} from '../types.js';

export const PENALTY_WEIGHTS = {
  GENDER_VIOLATION: 5000,
  CONSECUTIVE_REPEAT_PARTNER: 1000,
  HISTORICAL_REPEAT_PARTNER_STANDARD: 250,
  HISTORICAL_REPEAT_PARTNER_AMERICANO: 600,
  CONSECUTIVE_REPEAT_OPPONENT: 120,
  HISTORICAL_REPEAT_OPPONENT: 40,
  TEAM_SKILL_IMBALANCE: 80,
  COURT_SKILL_SPREAD: 15,
} as const;

export interface MatchmakingHistory {
  actualGamesPlayed: Map<string, number>;
  consecutiveSitOuts: Map<string, number>;
  partnerCounts: Map<string, number>;
  lastRoundPartners: Set<string>;
  opponentCounts: Map<string, number>;
  lastRoundOpponents: Set<string>;
}

export function pairKey(a: string, b: string): string {
  return a < b ? `${a}|${b}` : `${b}|${a}`;
}

export function isCourtGenderValid(
  teamA: readonly MatchmakingPlayer[],
  teamB: readonly MatchmakingPlayer[],
  format: SessionFormat,
  genderRule: GenderRule,
): boolean {
  if (genderRule === 'any') return true;

  if (genderRule === 'mens') {
    return teamA.every((p) => p.gender === 'M') && teamB.every((p) => p.gender === 'M');
  }

  if (genderRule === 'womens') {
    return teamA.every((p) => p.gender === 'F') && teamB.every((p) => p.gender === 'F');
  }

  // genderRule === 'mixed'
  if (format === 'doubles') {
    if (teamA.length !== 2 || teamB.length !== 2) return false;
    const teamAMixed =
      (teamA[0].gender === 'M' && teamA[1].gender === 'F') ||
      (teamA[0].gender === 'F' && teamA[1].gender === 'M');
    const teamBMixed =
      (teamB[0].gender === 'M' && teamB[1].gender === 'F') ||
      (teamB[0].gender === 'F' && teamB[1].gender === 'M');
    return teamAMixed && teamBMixed;
  }

  // Singles mixed: 1 M vs 1 F
  if (teamA.length !== 1 || teamB.length !== 1) return false;
  return (
    (teamA[0].gender === 'M' && teamB[0].gender === 'F') ||
    (teamA[0].gender === 'F' && teamB[0].gender === 'M')
  );
}

export function scoreCourt(
  teamA: readonly MatchmakingPlayer[],
  teamB: readonly MatchmakingPlayer[],
  config: MatchmakingConfig,
  history: MatchmakingHistory,
): number {
  let cost = 0;

  // 1. Gender rule penalty
  if (!isCourtGenderValid(teamA, teamB, config.format, config.genderRule)) {
    cost += PENALTY_WEIGHTS.GENDER_VIOLATION;
  }

  const isRotatingPointsMode =
    config.scheduleMode === 'americano' || config.scheduleMode === 'mexicano';
  const avoidRepeats = isRotatingPointsMode ? true : config.avoidRepeats;

  // 2. Partner repeat penalties (Doubles only)
  if (config.format === 'doubles' && avoidRepeats) {
    const partnerWeight = isRotatingPointsMode
      ? PENALTY_WEIGHTS.HISTORICAL_REPEAT_PARTNER_AMERICANO
      : PENALTY_WEIGHTS.HISTORICAL_REPEAT_PARTNER_STANDARD;

    if (teamA.length === 2) {
      const keyA = pairKey(teamA[0].id, teamA[1].id);
      if (history.lastRoundPartners.has(keyA)) {
        cost += PENALTY_WEIGHTS.CONSECUTIVE_REPEAT_PARTNER;
      }
      const kA = history.partnerCounts.get(keyA) ?? 0;
      if (kA > 0) {
        cost += partnerWeight * kA * kA;
      }
    }

    if (teamB.length === 2) {
      const keyB = pairKey(teamB[0].id, teamB[1].id);
      if (history.lastRoundPartners.has(keyB)) {
        cost += PENALTY_WEIGHTS.CONSECUTIVE_REPEAT_PARTNER;
      }
      const kB = history.partnerCounts.get(keyB) ?? 0;
      if (kB > 0) {
        cost += partnerWeight * kB * kB;
      }
    }
  }

  // 3. Opponent repeat penalties
  if (avoidRepeats) {
    for (const a of teamA) {
      for (const b of teamB) {
        const key = pairKey(a.id, b.id);
        if (history.lastRoundOpponents.has(key)) {
          cost += PENALTY_WEIGHTS.CONSECUTIVE_REPEAT_OPPONENT;
        }
        const k = history.opponentCounts.get(key) ?? 0;
        if (k > 0) {
          cost += PENALTY_WEIGHTS.HISTORICAL_REPEAT_OPPONENT * k * k;
        }
      }
    }
  }

  // 4. Skill balancing penalties
  if (config.skillBalancing) {
    let skillA = 0;
    let skillB = 0;
    let minSkill = Infinity;
    let maxSkill = -Infinity;

    for (const p of teamA) {
      skillA += p.skillLevel;
      if (p.skillLevel < minSkill) minSkill = p.skillLevel;
      if (p.skillLevel > maxSkill) maxSkill = p.skillLevel;
    }
    for (const p of teamB) {
      skillB += p.skillLevel;
      if (p.skillLevel < minSkill) minSkill = p.skillLevel;
      if (p.skillLevel > maxSkill) maxSkill = p.skillLevel;
    }

    const diff = Math.abs(skillA - skillB);
    const spread = maxSkill - minSkill;
    cost += PENALTY_WEIGHTS.TEAM_SKILL_IMBALANCE * diff;
    cost += PENALTY_WEIGHTS.COURT_SKILL_SPREAD * spread;
  }

  return cost;
}

export function genderWarningMessageKey(
  genderRule: Exclude<GenderRule, 'any'>,
): RoundWarning['messageKey'] {
  if (genderRule === 'mixed') return 'warnings.gender_fallback_mixed';
  if (genderRule === 'mens') return 'warnings.gender_fallback_mens';
  return 'warnings.gender_fallback_womens';
}

export function evaluateCourtGenderWarnings(
  matches: readonly GeneratedMatch[],
  playerMap: ReadonlyMap<string, MatchmakingPlayer>,
  format: SessionFormat,
  genderRule: GenderRule,
): RoundWarning[] {
  if (genderRule === 'any') return [];
  const messageKey = genderWarningMessageKey(genderRule);
  const warnings: RoundWarning[] = [];

  for (const match of matches) {
    const teamA = match.teamA
      .map((id) => playerMap.get(id))
      .filter((p): p is MatchmakingPlayer => p !== undefined);
    const teamB = match.teamB
      .map((id) => playerMap.get(id))
      .filter((p): p is MatchmakingPlayer => p !== undefined);

    if (!isCourtGenderValid(teamA, teamB, format, genderRule)) {
      warnings.push({
        code: 'GENDER_FALLBACK',
        courtNumber: match.courtNumber,
        messageKey,
      });
    }
  }

  return warnings;
}
