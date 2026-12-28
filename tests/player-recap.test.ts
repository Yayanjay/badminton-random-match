import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { computePlayerSessionRecap, sanitizeRecapFilename } from '../src/shared/recap/compute.js';
import { RECAP_CANVAS_HEIGHT, RECAP_CANVAS_WIDTH } from '../src/shared/recap/types.js';
import type {
  RoundDto,
  ScheduleMode,
  SessionFormat,
  SessionLeaderboardEntry,
  SessionPlayerDto,
  SessionSnapshotDto,
} from '../src/shared/types.js';

function makePlayer(id: string, displayName: string): SessionPlayerDto {
  return {
    id,
    sessionId: 'sess-1',
    playerId: `p-${id}`,
    displayName,
    gender: 'M',
    skillLevel: 3,
    status: 'active',
    joinRound: 1,
    joinPlayOffset: 0,
    createdAt: '2026-12-15T10:00:00Z',
  };
}

function makeLeaderboardFromRounds(
  players: SessionPlayerDto[],
  rounds: RoundDto[],
  scheduleMode: ScheduleMode,
): SessionLeaderboardEntry[] {
  const map = new Map<string, SessionLeaderboardEntry>();
  for (const p of players) {
    map.set(p.id, {
      sessionPlayerId: p.id,
      playerId: p.playerId,
      displayName: p.displayName,
      status: p.status,
      gamesPlayed: 0,
      wins: 0,
      losses: 0,
      draws: 0,
      pointsFor: 0,
      pointsAgainst: 0,
      pointDiff: 0,
      americanoPoints: 0,
    });
  }
  for (const r of rounds) {
    for (const m of r.matches) {
      if (m.status !== 'completed' || m.teamAScore === null || m.teamBScore === null) continue;
      for (const id of m.teamA) {
        const e = map.get(id)!;
        e.gamesPlayed += 1;
        if (m.teamAScore > m.teamBScore) e.wins += 1;
        else if (m.teamAScore < m.teamBScore) e.losses += 1;
        e.pointsFor += m.teamAScore;
        e.pointsAgainst += m.teamBScore;
        e.pointDiff = e.pointsFor - e.pointsAgainst;
        e.americanoPoints = e.pointsFor;
      }
      for (const id of m.teamB) {
        const e = map.get(id)!;
        e.gamesPlayed += 1;
        if (m.teamBScore > m.teamAScore) e.wins += 1;
        else if (m.teamBScore < m.teamAScore) e.losses += 1;
        e.pointsFor += m.teamBScore;
        e.pointsAgainst += m.teamAScore;
        e.pointDiff = e.pointsFor - e.pointsAgainst;
        e.americanoPoints = e.pointsFor;
      }
    }
  }
  const list = [...map.values()].filter((e) => e.gamesPlayed > 0);
  if (scheduleMode === 'americano') {
    list.sort(
      (a, b) =>
        b.americanoPoints - a.americanoPoints ||
        b.pointDiff - a.pointDiff ||
        b.wins - a.wins ||
        a.displayName.localeCompare(b.displayName),
    );
  } else {
    list.sort(
      (a, b) =>
        b.wins - a.wins ||
        b.pointDiff - a.pointDiff ||
        b.pointsFor - a.pointsFor ||
        a.displayName.localeCompare(b.displayName),
    );
  }
  return list;
}

function makeSnapshot(opts: {
  players: SessionPlayerDto[];
  rounds: RoundDto[];
  format?: SessionFormat;
  scheduleMode?: ScheduleMode;
  perCourtQueue?: boolean;
  endedAt?: string | null;
}): SessionSnapshotDto {
  const format = opts.format ?? 'doubles';
  const scheduleMode = opts.scheduleMode ?? 'round_by_round';
  return {
    session: {
      id: 'sess-1',
      clubId: 'club-1',
      title: 'Dpro Tuesday Night',
      status: opts.endedAt ? 'completed' : 'active',
      sport: 'badminton',
      format,
      genderRule: 'any',
      scheduleMode,
      scoringMode: 'badminton_rally',
      scoringConfig: {},
      courtCount: 2,
      targetScore: 21,
      totalRounds: null,
      perCourtQueue: opts.perCourtQueue ?? false,
      rules: {
        skillBalancing: true,
        avoidRepeats: true,
        fairBenchRotation: true,
      },
      startedAt: '2026-12-15T12:00:00Z',
      endedAt: opts.endedAt ?? null,
      createdAt: '2026-12-15T12:00:00Z',
      updatedAt: '2026-12-15T13:35:00Z',
    },
    players: opts.players,
    rounds: opts.rounds,
    leaderboard: makeLeaderboardFromRounds(opts.players, opts.rounds, scheduleMode),
    expense: {
      exists: false,
      expense: null,
      participants: [],
      summary: {
        currency: 'IDR',
        courtFee: 0,
        shuttlecockCost: 0,
        extraFee: 0,
        totalCost: 0,
        exactTotal: 0,
        payingCount: 0,
        exemptCount: 0,
        paidCount: 0,
        perPlayerShare: 0,
        exactPerPlayerShare: 0,
        roundingUnit: 1000,
        collectedAmount: 0,
        remainingAmount: 0,
      },
    },
  };
}

function makeRound(
  roundNumber: number,
  matches: Array<{
    courtNumber: number;
    teamA: string[];
    teamB: string[];
    teamAScore: number | null;
    teamBScore: number | null;
    status?: 'pending' | 'completed';
  }>,
): RoundDto {
  return {
    id: `r-${roundNumber}`,
    sessionId: 'sess-1',
    roundNumber,
    status: 'completed',
    reshuffleNonce: 0,
    warnings: [],
    matches: matches.map((m, i) => ({
      id: `m-${roundNumber}-${i}`,
      roundId: `r-${roundNumber}`,
      courtNumber: m.courtNumber,
      teamA: m.teamA,
      teamB: m.teamB,
      teamAScore: m.teamAScore,
      teamBScore: m.teamBScore,
      scoreDetail: null,
      status: m.status ?? 'completed',
      updatedAt: '2026-12-15T12:20:00Z',
    })),
    bench: [],
    createdAt: '2026-12-15T12:00:00Z',
    updatedAt: '2026-12-15T12:20:00Z',
  };
}

describe('Strava-Style Per-Session Player Recap (ZAY-52 / ZAY-53)', () => {
  it('locks canvas dimensions strictly to 9:16 (1080x1920) for Story/WA Status', () => {
    expect(RECAP_CANVAS_WIDTH).toBe(1080);
    expect(RECAP_CANVAS_HEIGHT).toBe(1920);
  });

  it('computes hero stats, tie-safe rank, best partner, clutch/biggest win, duration & MVP badge', () => {
    const players = [
      makePlayer('p1', 'Raka Pratama'),
      makePlayer('p2', 'Budi'),
      makePlayer('p3', 'Candra'),
      makePlayer('p4', 'Dodi'),
      makePlayer('p5', 'Eko'),
    ];
    // Out-of-order rounds to verify chronological sorting (perCourtQueue compatible)
    const rounds = [
      makeRound(3, [
        { courtNumber: 1, teamA: ['p1', 'p2'], teamB: ['p3', 'p4'], teamAScore: 22, teamBScore: 20 },
      ]),
      makeRound(1, [
        { courtNumber: 1, teamA: ['p1', 'p2'], teamB: ['p3', 'p4'], teamAScore: 21, teamBScore: 11 },
      ]),
      makeRound(2, [
        { courtNumber: 2, teamA: ['p1', 'p3'], teamB: ['p2', 'p4'], teamAScore: 18, teamBScore: 21 },
      ]),
    ];

    const snapshot = makeSnapshot({
      players,
      rounds,
      perCourtQueue: true,
      endedAt: '2026-12-15T13:35:00Z',
    });

    const raka = computePlayerSessionRecap(snapshot, 'p1')!;
    expect(raka).not.toBeNull();
    expect(raka.gamesPlayed).toBe(3);
    expect(raka.wins).toBe(2);
    expect(raka.losses).toBe(1);
    expect(raka.draws).toBe(0);
    expect(raka.winRatePct).toBe(67);
    expect(raka.pointsFor).toBe(61);
    expect(raka.pointsAgainst).toBe(52);
    expect(raka.pointDiff).toBe(9);
    expect(raka.avgPointsPerMatch).toBe(20.3);
    expect(raka.durationMinutes).toBe(95);
    expect(raka.rank).toBe(2); // Budi has 3W (2 with Raka + 1 against Raka) -> #1, Raka -> #2
    expect(raka.totalRankedPlayers).toBe(4);
    expect(raka.matches.map((m) => `${m.matchNumber}:${m.roundNumber}:${m.outcome}`)).toEqual([
      '1:1:W',
      '2:2:L',
      '3:3:W',
    ]);
    expect(raka.bestPartner).toEqual({
      sessionPlayerId: 'p2',
      displayName: 'Budi',
      games: 2,
      wins: 2,
      winRatePct: 100,
      pointDiff: 12,
    });
    expect(raka.biggestWin?.margin).toBe(10);
    expect(raka.clutchestWin).toEqual({
      pointsFor: 22,
      pointsAgainst: 20,
      margin: 2,
      roundNumber: 3,
      courtNumber: 1,
    });
    expect(raka.vibeKey).toBe('clutch');

    const budi = computePlayerSessionRecap(snapshot, 'p2')!;
    expect(budi.rank).toBe(1);
    expect(budi.longestWinStreak).toBe(3);
    expect(budi.vibeKey).toBe('mvp');

    // Player with 0 completed matches returns null rank and null vibeKey
    const eko = computePlayerSessionRecap(snapshot, 'p5')!;
    expect(eko.gamesPlayed).toBe(0);
    expect(eko.rank).toBeNull();
    expect(eko.vibeKey).toBeNull();
    expect(eko.bestPartner).toBeNull();
  });

  it('applies standard competition ranking for tied standings (1, 1, 3)', () => {
    const players = [
      makePlayer('p1', 'Adi'),
      makePlayer('p2', 'Budi'),
      makePlayer('p3', 'Candra'),
      makePlayer('p4', 'Dodi'),
    ];
    const rounds = [
      makeRound(1, [
        { courtNumber: 1, teamA: ['p1', 'p2'], teamB: ['p3', 'p4'], teamAScore: 21, teamBScore: 15 },
      ]),
    ];
    const snapshot = makeSnapshot({ players, rounds });
    expect(computePlayerSessionRecap(snapshot, 'p1')?.rank).toBe(1);
    expect(computePlayerSessionRecap(snapshot, 'p2')?.rank).toBe(1);
    expect(computePlayerSessionRecap(snapshot, 'p3')?.rank).toBe(3);
    expect(computePlayerSessionRecap(snapshot, 'p4')?.rank).toBe(3);
  });

  it('returns null for an unknown sessionPlayerId and applies tie-safe ranking (1, 1, 3) in americano mode', () => {
    const players = [
      makePlayer('p1', 'Adi'),
      makePlayer('p2', 'Budi'),
      makePlayer('p3', 'Candra'),
      makePlayer('p4', 'Dodi'),
    ];
    const rounds = [
      makeRound(1, [
        { courtNumber: 1, teamA: ['p1', 'p2'], teamB: ['p3', 'p4'], teamAScore: 21, teamBScore: 15 },
      ]),
    ];
    const snapshot = makeSnapshot({ players, rounds, scheduleMode: 'americano' });

    expect(computePlayerSessionRecap(snapshot, 'non-existent-player')).toBeNull();
    expect(computePlayerSessionRecap(snapshot, 'p1')?.rank).toBe(1);
    expect(computePlayerSessionRecap(snapshot, 'p2')?.rank).toBe(1);
    expect(computePlayerSessionRecap(snapshot, 'p3')?.rank).toBe(3);
    expect(computePlayerSessionRecap(snapshot, 'p4')?.rank).toBe(3);
  });

  it('handles draws cleanly, resets win streaks, and omits bestPartner in Singles', () => {
    const players = [makePlayer('p1', 'Adi'), makePlayer('p2', 'Budi')];
    const rounds = [
      makeRound(1, [{ courtNumber: 1, teamA: ['p1'], teamB: ['p2'], teamAScore: 21, teamBScore: 15 }]),
      makeRound(2, [{ courtNumber: 1, teamA: ['p1'], teamB: ['p2'], teamAScore: 15, teamBScore: 15 }]),
      makeRound(3, [{ courtNumber: 1, teamA: ['p1'], teamB: ['p2'], teamAScore: 21, teamBScore: 10 }]),
    ];
    const snapshot = makeSnapshot({ players, rounds, format: 'singles' });
    const adi = computePlayerSessionRecap(snapshot, 'p1')!;
    expect(adi.wins).toBe(2);
    expect(adi.draws).toBe(1);
    expect(adi.losses).toBe(0);
    expect(adi.longestWinStreak).toBe(1); // draw broke the streak
    expect(adi.currentStreak).toEqual({ type: 'W', count: 1 });
    expect(adi.bestPartner).toBeNull();
  });

  it('covers all 7 branches of the deterministic Vibe Badge priority tree + Americano mode', () => {
    // 1. hot_streak (not rank #1 because someone else won more / higher diff, yet 3W streak)
    const p = [
      makePlayer('a', 'Alpha'),
      makePlayer('b', 'Beta'),
      makePlayer('c', 'Gamma'),
      makePlayer('d', 'Delta'),
    ];
    const hotRounds = [
      makeRound(1, [{ courtNumber: 1, teamA: ['a', 'b'], teamB: ['c', 'd'], teamAScore: 21, teamBScore: 10 }]),
      makeRound(2, [{ courtNumber: 1, teamA: ['a', 'b'], teamB: ['c', 'd'], teamAScore: 21, teamBScore: 10 }]),
      makeRound(3, [{ courtNumber: 1, teamA: ['a', 'b'], teamB: ['c', 'd'], teamAScore: 21, teamBScore: 10 }]),
      makeRound(4, [{ courtNumber: 1, teamA: ['a', 'c'], teamB: ['b', 'd'], teamAScore: 21, teamBScore: 18 }]),
    ];
    // Alpha has 4W (#1 -> mvp), Beta has 3W streak (#2 -> hot_streak)
    const hotSnap = makeSnapshot({ players: p, rounds: hotRounds });
    expect(computePlayerSessionRecap(hotSnap, 'a')?.vibeKey).toBe('mvp');
    expect(computePlayerSessionRecap(hotSnap, 'b')?.vibeKey).toBe('hot_streak');

    // 2. smash_machine (not rank 1, no 3W streak, no clutch, winRate >= 65 & diff >= 10)
    const smashRounds = [
      makeRound(1, [{ courtNumber: 1, teamA: ['a', 'b'], teamB: ['c', 'd'], teamAScore: 21, teamBScore: 5 }]),
      makeRound(2, [{ courtNumber: 1, teamA: ['a', 'b'], teamB: ['c', 'd'], teamAScore: 21, teamBScore: 6 }]),
      makeRound(3, [{ courtNumber: 1, teamA: ['a', 'c'], teamB: ['b', 'd'], teamAScore: 21, teamBScore: 15 }]),
    ];
    const smashSnap = makeSnapshot({ players: p, rounds: smashRounds });
    expect(computePlayerSessionRecap(smashSnap, 'b')?.vibeKey).toBe('smash_machine');

    // 3. iron_lung (max games >= 4, lost all, low avg points)
    const ironRounds = [
      makeRound(1, [{ courtNumber: 1, teamA: ['a', 'b'], teamB: ['c', 'd'], teamAScore: 21, teamBScore: 10 }]),
      makeRound(2, [{ courtNumber: 1, teamA: ['a', 'b'], teamB: ['c', 'd'], teamAScore: 21, teamBScore: 10 }]),
      makeRound(3, [{ courtNumber: 1, teamA: ['a', 'b'], teamB: ['c', 'd'], teamAScore: 21, teamBScore: 10 }]),
      makeRound(4, [{ courtNumber: 1, teamA: ['a', 'b'], teamB: ['c', 'd'], teamAScore: 21, teamBScore: 10 }]),
    ];
    const ironSnap = makeSnapshot({ players: p, rounds: ironRounds });
    expect(computePlayerSessionRecap(ironSnap, 'c')?.vibeKey).toBe('iron_lung');

    // 4. point_hunter (Americano points >= 50 or avg >= 18 without triggering higher rules)
    const hunterRounds = [
      makeRound(1, [{ courtNumber: 1, teamA: ['a', 'b'], teamB: ['c', 'd'], teamAScore: 21, teamBScore: 18 }]),
      makeRound(2, [{ courtNumber: 1, teamA: ['a', 'b'], teamB: ['c', 'd'], teamAScore: 21, teamBScore: 19 }]),
      makeRound(3, [{ courtNumber: 1, teamA: ['a', 'b'], teamB: ['c', 'd'], teamAScore: 21, teamBScore: 18 }]),
    ];
    const hunterSnap = makeSnapshot({ players: p, rounds: hunterRounds, scheduleMode: 'americano' });
    const gamma = computePlayerSessionRecap(hunterSnap, 'c')!;
    expect(gamma.americanoPoints).toBe(55);
    expect(gamma.vibeKey).toBe('point_hunter');

    // 5. cardio_enjoyer (fallback when <4 games, low avg, 0 wins)
    const cardioRounds = [
      makeRound(1, [{ courtNumber: 1, teamA: ['a', 'b'], teamB: ['c', 'd'], teamAScore: 21, teamBScore: 8 }]),
      makeRound(2, [{ courtNumber: 1, teamA: ['a', 'b'], teamB: ['c', 'd'], teamAScore: 21, teamBScore: 9 }]),
    ];
    const cardioSnap = makeSnapshot({ players: p, rounds: cardioRounds });
    expect(computePlayerSessionRecap(cardioSnap, 'c')?.vibeKey).toBe('cardio_enjoyer');
  });

  it('sanitizes filenames safely across unicode, spaces, symbols, and long names', () => {
    expect(sanitizeRecapFilename('Raka Pratama!', 'noir_volt', 'poster')).toBe(
      'courtmatch-recap-raka-pratama-noir_volt-poster.png',
    );
    expect(sanitizeRecapFilename('Éclair / Café #1', 'aqua_glass', 'overlay')).toBe(
      'courtmatch-recap-eclair-cafe-1-aqua_glass-overlay.png',
    );
    expect(sanitizeRecapFilename('   ***   ', 'blaze_heat', 'overlay')).toBe(
      'courtmatch-recap-player-blaze_heat-overlay.png',
    );
    const longSlug = sanitizeRecapFilename('A'.repeat(80), 'broadcast_card', 'poster');
    expect(longSlug.length).toBeLessThanOrEqual(86);
  });

  it('computes Padel Mexicano points/draws and Padel Tournament sets/games/clutch wins', () => {
    const players = [
      makePlayer('p1', 'Raka'),
      makePlayer('p2', 'Budi'),
      makePlayer('p3', 'Candra'),
      makePlayer('p4', 'Dodi'),
    ];
    // 1. Social Padel Mexicano with a draw (12-12)
    const mexRounds = [
      makeRound(1, [{ courtNumber: 1, teamA: ['p1', 'p2'], teamB: ['p3', 'p4'], teamAScore: 15, teamBScore: 9 }]),
      makeRound(2, [{ courtNumber: 1, teamA: ['p1', 'p3'], teamB: ['p2', 'p4'], teamAScore: 12, teamBScore: 12 }]),
    ];
    const mexSnap = makeSnapshot({ players, rounds: mexRounds, scheduleMode: 'mexicano' });
    mexSnap.session.sport = 'padel';
    mexSnap.session.scoringMode = 'padel_social';
    const mexRecap = computePlayerSessionRecap(mexSnap, 'p1')!;
    expect(mexRecap.sport).toBe('padel');
    expect(mexRecap.scoringMode).toBe('padel_social');
    expect(mexRecap.americanoPoints).toBe(27);
    expect(mexRecap.wins).toBe(1);
    expect(mexRecap.draws).toBe(1);
    expect(mexRecap.losses).toBe(0);

    // 2. Tournament Padel with tiebreak 7-6 and 6-4 sets
    const tourneyRounds = [
      makeRound(1, [{ courtNumber: 1, teamA: ['p1', 'p2'], teamB: ['p3', 'p4'], teamAScore: 7, teamBScore: 6 }]),
    ];
    tourneyRounds[0]!.matches[0]!.scoreDetail = {
      version: 1,
      entryMode: 'quick',
      sets: [
        {
          setNumber: 1,
          gamesA: 7,
          gamesB: 6,
          tiebreakA: 9,
          tiebreakB: 7,
          isSuperTiebreak: false,
          isComplete: true,
          winner: 'A',
        },
      ],
      currentGame: null,
      isComplete: true,
      winner: 'A',
    };
    const tourneySnap = makeSnapshot({ players, rounds: tourneyRounds });
    tourneySnap.session.sport = 'padel';
    tourneySnap.session.scoringMode = 'padel_tournament';
    const tourneyRecap = computePlayerSessionRecap(tourneySnap, 'p1')!;
    expect(tourneyRecap.sport).toBe('padel');
    expect(tourneyRecap.scoringMode).toBe('padel_tournament');
    expect(tourneyRecap.setsWon).toBe(1);
    expect(tourneyRecap.setsLost).toBe(0);
    expect(tourneyRecap.setDiff).toBe(1);
    expect(tourneyRecap.gamesWon).toBe(7);
    expect(tourneyRecap.gamesLost).toBe(6);
    expect(tourneyRecap.gameDiff).toBe(1);
    expect(tourneyRecap.clutchestWin?.scoreLabel).toBe('7-6');
    expect(tourneyRecap.matches[0]?.setScoreLabel).toBe('7-6');
  });

  it('keeps complete EN and ID i18n key parity for all recap.* keys', () => {
    const enPath = path.resolve(import.meta.dirname, '../src/web/lib/i18n/en.json');
    const idPath = path.resolve(import.meta.dirname, '../src/web/lib/i18n/id.json');
    const en = JSON.parse(fs.readFileSync(enPath, 'utf8')) as Record<string, string>;
    const id = JSON.parse(fs.readFileSync(idPath, 'utf8')) as Record<string, string>;
    const enKeys = Object.keys(en).sort();
    const idKeys = Object.keys(id).sort();
    expect(enKeys).toEqual(idKeys);
    expect(enKeys.filter((k) => k.startsWith('recap.')).length).toBeGreaterThanOrEqual(35);
  });
});
