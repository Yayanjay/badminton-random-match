import { describe, expect, it } from 'vitest';
import { generateFullSchedule, generateNextRound } from '../src/shared/matchmaking/engine.js';
import { pairKey } from '../src/shared/matchmaking/scoring.js';
import { applyPlayerSwap } from '../src/shared/matchmaking/swap.js';
import {
  AppError,
  type Gender,
  type HistoricalRound,
  type MatchmakingConfig,
  type MatchmakingPlayer,
} from '../src/shared/types.js';

function makePlayers(
  count: number,
  opts?: {
    genders?: Array<Gender | null>;
    skills?: number[];
    joinRound?: number;
    joinPlayOffset?: number;
  },
): MatchmakingPlayer[] {
  return Array.from({ length: count }, (_, i) => ({
    id: `sp-${String(i + 1).padStart(2, '0')}`,
    gender: opts?.genders ? opts.genders[i] ?? null : i % 2 === 0 ? 'M' : 'F',
    skillLevel: opts?.skills ? opts.skills[i] ?? 3 : ((i % 5) + 1),
    status: 'active',
    joinRound: opts?.joinRound ?? 1,
    joinPlayOffset: opts?.joinPlayOffset ?? 0,
  }));
}

const baseDoublesConfig: MatchmakingConfig = {
  format: 'doubles',
  genderRule: 'any',
  scheduleMode: 'round_by_round',
  courtCount: 2,
  skillBalancing: true,
  avoidRepeats: true,
  fairBenchRotation: true,
};

describe('Matchmaking Engine', () => {
  it('handles odd player counts (5, 7, 9, 11) with fair bench rotation and zero consecutive double-benching', () => {
    for (const count of [5, 7, 9, 11]) {
      const players = makePlayers(count);
      const courts = count >= 8 ? 2 : 1;
      const config: MatchmakingConfig = { ...baseDoublesConfig, courtCount: courts };
      const rounds = generateFullSchedule({
        sessionId: `odd-${count}`,
        startRoundNumber: 1,
        totalRounds: 8,
        players,
        config,
        priorRounds: [],
      });

      const expectedBenchCount = count - Math.min(courts, Math.floor(count / 4)) * 4;
      const games = new Map<string, number>();
      for (const p of players) games.set(p.id, 0);

      for (let r = 0; r < rounds.length; r += 1) {
        const round = rounds[r];
        expect(round.bench.length).toBe(expectedBenchCount);

        // No player appears twice in a round
        const seen = new Set<string>();
        for (const m of round.matches) {
          for (const id of [...m.teamA, ...m.teamB]) {
            expect(seen.has(id)).toBe(false);
            seen.add(id);
            games.set(id, (games.get(id) ?? 0) + 1);
          }
        }
        for (const id of round.bench) {
          expect(seen.has(id)).toBe(false);
          seen.add(id);
        }
        expect(seen.size).toBe(count);

        // Verify zero consecutive double-benching whenever active >= 2 * benchCount
        if (r > 0 && count >= 2 * expectedBenchCount) {
          const prevBench = new Set(rounds[r - 1].bench);
          for (const b of round.bench) {
            expect(prevBench.has(b)).toBe(false);
          }
        }
      }

      // Game counts across all players should differ by at most 1
      const counts = [...games.values()];
      expect(Math.max(...counts) - Math.min(...counts)).toBeLessThanOrEqual(1);
    }
  });

  it('gracefully reduces usableCourts when courtCount exceeds available players', () => {
    const players = makePlayers(6);
    const round = generateNextRound({
      sessionId: 'courts-gt-players',
      roundNumber: 1,
      reshuffleNonce: 0,
      players,
      config: { ...baseDoublesConfig, courtCount: 3 },
      priorRounds: [],
    });

    expect(round.matches).toHaveLength(1);
    expect(round.bench).toHaveLength(2);

    // Singles with 3 players and 2 courts -> 1 court, 1 bench
    const singlesRound = generateNextRound({
      sessionId: 'singles-3',
      roundNumber: 1,
      reshuffleNonce: 0,
      players: makePlayers(3),
      config: { ...baseDoublesConfig, format: 'singles', courtCount: 2 },
      priorRounds: [],
    });
    expect(singlesRound.matches).toHaveLength(1);
    expect(singlesRound.matches[0].teamA).toHaveLength(1);
    expect(singlesRound.matches[0].teamB).toHaveLength(1);
    expect(singlesRound.bench).toHaveLength(1);
  });

  it('throws INSUFFICIENT_PLAYERS when fewer active players than 1 court', () => {
    expect(() =>
      generateNextRound({
        sessionId: 'insuff-doubles',
        roundNumber: 1,
        reshuffleNonce: 0,
        players: makePlayers(3),
        config: baseDoublesConfig,
        priorRounds: [],
      }),
    ).toThrowError(AppError);

    try {
      generateNextRound({
        sessionId: 'insuff-doubles',
        roundNumber: 1,
        reshuffleNonce: 0,
        players: makePlayers(3),
        config: baseDoublesConfig,
        priorRounds: [],
      });
    } catch (err) {
      expect(err).toBeInstanceOf(AppError);
      expect((err as AppError).code).toBe('INSUFFICIENT_PLAYERS');
      expect((err as AppError).details).toEqual({ required: 4, active: 3 });
    }
  });

  it('prioritizes late joiner immediately on arrival round and balances play via joinPlayOffset', () => {
    const players = makePlayers(5);
    const config: MatchmakingConfig = { ...baseDoublesConfig, courtCount: 1 };
    const r1 = generateNextRound({
      sessionId: 'late-join',
      roundNumber: 1,
      reshuffleNonce: 0,
      players,
      config,
      priorRounds: [],
    });
    const r2 = generateNextRound({
      sessionId: 'late-join',
      roundNumber: 2,
      reshuffleNonce: 0,
      players,
      config,
      priorRounds: [r1],
    });

    // Late joiner arrives for round 3; min games among existing active players after 2 rounds is 1
    const latePlayer: MatchmakingPlayer = {
      id: 'sp-late',
      gender: 'M',
      skillLevel: 3,
      status: 'active',
      joinRound: 3,
      joinPlayOffset: 1,
    };

    const withLate = [...players, latePlayer];
    const r3 = generateNextRound({
      sessionId: 'late-join',
      roundNumber: 3,
      reshuffleNonce: 0,
      players: withLate,
      config,
      priorRounds: [r1, r2],
    });

    // Late joiner must NOT be benched on arrival round
    expect(r3.bench).not.toContain('sp-late');
    const playingR3 = r3.matches.flatMap((m) => [...m.teamA, ...m.teamB]);
    expect(playingR3).toContain('sp-late');
  });

  it('excludes resting and left players from matches and bench', () => {
    const players = makePlayers(6);
    players[4].status = 'resting';
    players[5].status = 'left';

    const round = generateNextRound({
      sessionId: 'dropout-test',
      roundNumber: 1,
      reshuffleNonce: 0,
      players,
      config: { ...baseDoublesConfig, courtCount: 2 },
      priorRounds: [],
    });

    const allAssigned = [
      ...round.matches.flatMap((m) => [...m.teamA, ...m.teamB]),
      ...round.bench,
    ];
    expect(allAssigned).toHaveLength(4);
    expect(allAssigned).not.toContain(players[4].id);
    expect(allAssigned).not.toContain(players[5].id);

    // Dropping one more leaves 3 active -> INSUFFICIENT_PLAYERS
    players[3].status = 'left';
    expect(() =>
      generateNextRound({
        sessionId: 'dropout-test',
        roundNumber: 2,
        reshuffleNonce: 0,
        players,
        config: { ...baseDoublesConfig, courtCount: 2 },
        priorRounds: [round],
      }),
    ).toThrowError(AppError);
  });

  it('handles gender rules and emits GENDER_FALLBACK warnings on uneven counts (7M+1F, 6M+2F, mens/womens)', () => {
    // 7M + 1F across 2 courts in Mixed Doubles -> both courts cannot be strict mixed
    const p7m1f = makePlayers(8, {
      genders: ['M', 'M', 'M', 'M', 'M', 'M', 'M', 'F'],
    });
    const round7m1f = generateNextRound({
      sessionId: 'mixed-7m1f',
      roundNumber: 1,
      reshuffleNonce: 0,
      players: p7m1f,
      config: { ...baseDoublesConfig, genderRule: 'mixed', courtCount: 2 },
      priorRounds: [],
    });
    expect(round7m1f.matches).toHaveLength(2);
    expect(round7m1f.warnings).toHaveLength(2);
    expect(round7m1f.warnings.every((w) => w.code === 'GENDER_FALLBACK')).toBe(true);
    expect(
      round7m1f.warnings.every((w) => w.messageKey === 'warnings.gender_fallback_mixed'),
    ).toBe(true);

    // 6M + 2F across 2 courts in Mixed Doubles -> Court 1 strict mixed, Court 2 fallback
    const p6m2f = makePlayers(8, {
      genders: ['M', 'M', 'M', 'M', 'M', 'M', 'F', 'F'],
    });
    const round6m2f = generateNextRound({
      sessionId: 'mixed-6m2f',
      roundNumber: 1,
      reshuffleNonce: 0,
      players: p6m2f,
      config: { ...baseDoublesConfig, genderRule: 'mixed', courtCount: 2 },
      priorRounds: [],
    });
    expect(round6m2f.warnings).toEqual([
      {
        code: 'GENDER_FALLBACK',
        courtNumber: 2,
        messageKey: 'warnings.gender_fallback_mixed',
      },
    ]);

    // Mens rule with 3M + 1F -> fallback warning warnings.gender_fallback_mens
    const p3m1f = makePlayers(4, { genders: ['M', 'M', 'M', 'F'] });
    const mensFallback = generateNextRound({
      sessionId: 'mens-fallback',
      roundNumber: 1,
      reshuffleNonce: 0,
      players: p3m1f,
      config: { ...baseDoublesConfig, genderRule: 'mens', courtCount: 1 },
      priorRounds: [],
    });
    expect(mensFallback.warnings).toEqual([
      { code: 'GENDER_FALLBACK', courtNumber: 1, messageKey: 'warnings.gender_fallback_mens' },
    ]);

    // Womens rule with 2F + 2M -> fallback warning warnings.gender_fallback_womens
    const p2f2m = makePlayers(4, { genders: ['F', 'F', 'M', 'M'] });
    const womensFallback = generateNextRound({
      sessionId: 'womens-fallback',
      roundNumber: 1,
      reshuffleNonce: 0,
      players: p2f2m,
      config: { ...baseDoublesConfig, genderRule: 'womens', courtCount: 1 },
      priorRounds: [],
    });
    expect(womensFallback.warnings).toEqual([
      { code: 'GENDER_FALLBACK', courtNumber: 1, messageKey: 'warnings.gender_fallback_womens' },
    ]);
  });

  it('maximizes partner variety in Americano mode even when toggles are passed as false', () => {
    const players = makePlayers(8, { skills: [3, 3, 3, 3, 3, 3, 3, 3] });
    const rounds = generateFullSchedule({
      sessionId: 'americano-8',
      startRoundNumber: 1,
      totalRounds: 7,
      players,
      config: {
        format: 'doubles',
        genderRule: 'any',
        scheduleMode: 'americano',
        courtCount: 2,
        skillBalancing: false,
        avoidRepeats: false, // Americano must force true
        fairBenchRotation: false, // Americano must force true
      },
      priorRounds: [],
    });

    // With 8 players over 7 rounds (28 total partner pairs possible = C(8,2) = 28),
    // Americano should produce very high unique partner variety (>= 22 unique pairs out of 28 slots)
    const partnerPairs = new Set<string>();
    for (const r of rounds) {
      for (const m of r.matches) {
        partnerPairs.add(pairKey(m.teamA[0], m.teamA[1]));
        partnerPairs.add(pairKey(m.teamB[0], m.teamB[1]));
      }
    }
    expect(partnerPairs.size).toBeGreaterThanOrEqual(22);
  });

  it('is strictly deterministic with same seed and changes assignments on reshuffleNonce increment', () => {
    const players = makePlayers(10);
    const config: MatchmakingConfig = { ...baseDoublesConfig, courtCount: 2 };

    const a = generateNextRound({
      sessionId: 'det-session',
      roundNumber: 1,
      reshuffleNonce: 0,
      players,
      config,
      priorRounds: [],
    });
    const b = generateNextRound({
      sessionId: 'det-session',
      roundNumber: 1,
      reshuffleNonce: 0,
      players,
      config,
      priorRounds: [],
    });
    expect(a).toEqual(b);

    // At least one of nonces 1..5 produces a distinct assignment
    const serializedA = JSON.stringify({ matches: a.matches, bench: a.bench });
    let foundDifferent = false;
    for (let nonce = 1; nonce <= 5; nonce += 1) {
      const reshuffled = generateNextRound({
        sessionId: 'det-session',
        roundNumber: 1,
        reshuffleNonce: nonce,
        players,
        config,
        priorRounds: [],
      });
      if (JSON.stringify({ matches: reshuffled.matches, bench: reshuffled.bench }) !== serializedA) {
        foundDifferent = true;
        break;
      }
    }
    expect(foundDifferent).toBe(true);
  });

  it('swaps any two slots including court-to-bench and re-evaluates gender warnings', () => {
    const players = makePlayers(6, { genders: ['M', 'F', 'M', 'F', 'M', 'M'] });
    // Give sp-05 and sp-06 joinPlayOffset=1 so sp-01..sp-04 (2M+2F) are selected for court 1
    players[4].joinPlayOffset = 1;
    players[5].joinPlayOffset = 1;
    const playerMap = new Map(players.map((p) => [p.id, p]));

    const round = generateNextRound({
      sessionId: 'swap-test',
      roundNumber: 1,
      reshuffleNonce: 0,
      players,
      config: { ...baseDoublesConfig, genderRule: 'mixed', courtCount: 1 },
      priorRounds: [],
    });

    // Initial court must be strict Mixed (M+F vs M+F) with 0 warnings
    expect(round.warnings).toEqual([]);

    const playing = [...round.matches[0].teamA, ...round.matches[0].teamB];
    const femaleOnCourt = playing.find((id) => playerMap.get(id)?.gender === 'F')!;
    const maleOnBench = round.bench.find((id) => playerMap.get(id)?.gender === 'M')!;
    expect(femaleOnCourt).toBeTruthy();
    expect(maleOnBench).toBeTruthy();

    // Swap female on court with male on bench -> triggers GENDER_FALLBACK on court 1
    const swapped = applyPlayerSwap({
      matches: round.matches,
      bench: round.bench,
      playerAId: femaleOnCourt,
      playerBId: maleOnBench,
      playerMap,
      format: 'doubles',
      genderRule: 'mixed',
    });

    expect(swapped.bench).toContain(femaleOnCourt);
    expect(swapped.bench).not.toContain(maleOnBench);
    expect(swapped.warnings).toEqual([
      { code: 'GENDER_FALLBACK', courtNumber: 1, messageKey: 'warnings.gender_fallback_mixed' },
    ]);

    // Swapping back restores strict mixed court with 0 warnings
    const restored = applyPlayerSwap({
      matches: swapped.matches,
      bench: swapped.bench,
      playerAId: femaleOnCourt,
      playerBId: maleOnBench,
      playerMap,
      format: 'doubles',
      genderRule: 'mixed',
    });
    expect(restored.warnings).toEqual([]);

    // Also test team-to-team swap breaking Mixed (M+M vs F+F)
    const maleOnA = restored.matches[0].teamA.find((id) => playerMap.get(id)?.gender === 'M')!;
    const femaleOnB = restored.matches[0].teamB.find((id) => playerMap.get(id)?.gender === 'F')!;
    const teamSwapped = applyPlayerSwap({
      matches: restored.matches,
      bench: restored.bench,
      playerAId: maleOnA,
      playerBId: femaleOnB,
      playerMap,
      format: 'doubles',
      genderRule: 'mixed',
    });
    expect(teamSwapped.warnings).toEqual([
      { code: 'GENDER_FALLBACK', courtNumber: 1, messageKey: 'warnings.gender_fallback_mixed' },
    ]);

    // Sanity check: HistoricalRound compatibility
    const hist: HistoricalRound = {
      roundNumber: round.roundNumber,
      matches: restored.matches,
      bench: restored.bench,
    };
    expect(hist.matches[0].teamA).toHaveLength(2);
  });
});
