import { describe, expect, it } from 'vitest';
import { generateFullSchedule, generateNextRound } from '../src/shared/matchmaking/engine.js';
import type {
  Gender,
  GenderRule,
  MatchmakingConfig,
  MatchmakingPlayer,
  ScheduleMode,
} from '../src/shared/types.js';

function createPrng(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe('Matchmaking 1000-Roster Property Verification (ZAY-38)', () => {
  it('satisfies core fairness, anti-double-booking, and fallback invariants across 1000 random rosters', () => {
    const rand = createPrng(20261215);
    const modes: ScheduleMode[] = ['round_by_round', 'full_schedule', 'americano'];
    const genderRules: GenderRule[] = ['any', 'mixed', 'mens', 'womens'];
    const genders: Array<Gender | null> = ['M', 'F', null];

    for (let i = 0; i < 1000; i += 1) {
      const format = rand() < 0.75 ? 'doubles' : 'singles';
      const minPlayers = format === 'doubles' ? 4 : 2;
      const maxPlayers = format === 'doubles' ? 20 : 12;
      const playerCount = minPlayers + Math.floor(rand() * (maxPlayers - minPlayers + 1));
      const courtCount = 1 + Math.floor(rand() * 6);
      const scheduleMode = modes[i % modes.length];
      const genderRule: GenderRule =
        format === 'singles' ? 'any' : genderRules[Math.floor(rand() * genderRules.length)];

      const players: MatchmakingPlayer[] = Array.from({ length: playerCount }, (_, idx) => ({
        id: `p-${i}-${idx}`,
        gender: genders[Math.floor(rand() * genders.length)],
        skillLevel: 1 + Math.floor(rand() * 5),
        status: 'active',
        joinRound: 1,
        joinPlayOffset: 0,
      }));

      const config: MatchmakingConfig = {
        format,
        genderRule,
        scheduleMode,
        courtCount,
        skillBalancing: rand() < 0.7,
        avoidRepeats: scheduleMode === 'americano' ? true : rand() < 0.8,
        fairBenchRotation: scheduleMode === 'americano' ? true : rand() < 0.85,
      };

      const totalRounds = 3;
      const rounds =
        scheduleMode === 'round_by_round'
          ? [
              generateNextRound({
                sessionId: `prop-${i}`,
                roundNumber: 1,
                reshuffleNonce: 0,
                players,
                config,
                priorRounds: [],
              }),
            ]
          : generateFullSchedule({
              sessionId: `prop-${i}`,
              startRoundNumber: 1,
              totalRounds,
              players,
              config,
              priorRounds: [],
            });

      const playersPerMatch = format === 'doubles' ? 4 : 2;
      const expectedCourts = Math.min(courtCount, Math.floor(playerCount / playersPerMatch));
      const gamesPlayed = new Map<string, number>(players.map((p) => [p.id, 0]));

      for (const round of rounds) {
        expect(round.matches.length).toBe(expectedCourts);

        const seen = new Set<string>();
        for (const match of round.matches) {
          const teamSize = format === 'doubles' ? 2 : 1;
          expect(match.teamA.length).toBe(teamSize);
          expect(match.teamB.length).toBe(teamSize);
          for (const id of [...match.teamA, ...match.teamB]) {
            expect(seen.has(id)).toBe(false);
            seen.add(id);
            gamesPlayed.set(id, (gamesPlayed.get(id) ?? 0) + 1);
          }
        }

        for (const benchId of round.bench) {
          expect(seen.has(benchId)).toBe(false);
          seen.add(benchId);
        }

        // Every active player must be either on court or on bench
        expect(seen.size).toBe(playerCount);
      }

      if (config.fairBenchRotation && rounds.length > 1) {
        const counts = [...gamesPlayed.values()];
        expect(Math.max(...counts) - Math.min(...counts)).toBeLessThanOrEqual(1);
      }
    }
  }, 30_000);
});
