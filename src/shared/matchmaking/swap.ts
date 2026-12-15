import {
  AppError,
  type GenderRule,
  type GeneratedMatch,
  type MatchmakingPlayer,
  type RoundWarning,
  type SessionFormat,
} from '../types.js';
import { evaluateCourtGenderWarnings } from './scoring.js';

type SlotLocation =
  | { kind: 'match'; matchIndex: number; team: 'teamA' | 'teamB'; slotIndex: number }
  | { kind: 'bench'; benchIndex: number };

function findPlayerSlot(
  matches: readonly GeneratedMatch[],
  bench: readonly string[],
  playerId: string,
): SlotLocation | null {
  for (let m = 0; m < matches.length; m += 1) {
    const match = matches[m];
    const idxA = match.teamA.indexOf(playerId);
    if (idxA !== -1) {
      return { kind: 'match', matchIndex: m, team: 'teamA', slotIndex: idxA };
    }
    const idxB = match.teamB.indexOf(playerId);
    if (idxB !== -1) {
      return { kind: 'match', matchIndex: m, team: 'teamB', slotIndex: idxB };
    }
  }

  const benchIdx = bench.indexOf(playerId);
  if (benchIdx !== -1) {
    return { kind: 'bench', benchIndex: benchIdx };
  }
  return null;
}

function setSlotValue(
  matches: GeneratedMatch[],
  bench: string[],
  loc: SlotLocation,
  playerId: string,
): void {
  if (loc.kind === 'bench') {
    bench[loc.benchIndex] = playerId;
  } else {
    matches[loc.matchIndex][loc.team][loc.slotIndex] = playerId;
  }
}

export interface SwapResult {
  matches: GeneratedMatch[];
  bench: string[];
  warnings: RoundWarning[];
}

export function applyPlayerSwap(params: {
  matches: readonly GeneratedMatch[];
  bench: readonly string[];
  playerAId: string;
  playerBId: string;
  playerMap: ReadonlyMap<string, MatchmakingPlayer>;
  format: SessionFormat;
  genderRule: GenderRule;
}): SwapResult {
  const { matches, bench, playerAId, playerBId, playerMap, format, genderRule } = params;

  if (playerAId === playerBId) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Cannot swap a player with themselves.');
  }

  const locA = findPlayerSlot(matches, bench, playerAId);
  const locB = findPlayerSlot(matches, bench, playerBId);

  if (!locA || !locB) {
    throw new AppError(
      400,
      'VALIDATION_ERROR',
      'Both players must exist in the current round (on a court or on the bench).',
      { foundA: locA !== null, foundB: locB !== null },
    );
  }

  const nextMatches: GeneratedMatch[] = matches.map((m) => ({
    courtNumber: m.courtNumber,
    teamA: [...m.teamA],
    teamB: [...m.teamB],
  }));
  const nextBench = [...bench];

  setSlotValue(nextMatches, nextBench, locA, playerBId);
  setSlotValue(nextMatches, nextBench, locB, playerAId);

  const warnings = evaluateCourtGenderWarnings(nextMatches, playerMap, format, genderRule);

  return {
    matches: nextMatches,
    bench: nextBench,
    warnings,
  };
}
