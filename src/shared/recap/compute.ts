import type {
  ScheduleMode,
  SessionLeaderboardEntry,
  SessionSnapshotDto,
} from '../types.js';
import type {
  PlayerSessionRecap,
  RecapBackgroundMode,
  RecapMatchHighlight,
  RecapMatchItem,
  RecapOutcome,
  RecapPartnerHighlight,
  RecapStyleId,
  RecapVibeKey,
} from './types.js';

function sameStandingKeys(
  a: SessionLeaderboardEntry,
  b: SessionLeaderboardEntry,
  scheduleMode: ScheduleMode,
): boolean {
  if (scheduleMode === 'americano') {
    return (
      a.americanoPoints === b.americanoPoints &&
      a.pointDiff === b.pointDiff &&
      a.wins === b.wins
    );
  }
  return a.wins === b.wins && a.pointDiff === b.pointDiff && a.pointsFor === b.pointsFor;
}

function computeStandardCompetitionRank(
  leaderboard: SessionLeaderboardEntry[],
  sessionPlayerId: string,
  scheduleMode: ScheduleMode,
): number | null {
  let currentRank = 1;
  for (let i = 0; i < leaderboard.length; i++) {
    const entry = leaderboard[i]!;
    if (i > 0 && !sameStandingKeys(leaderboard[i - 1]!, entry, scheduleMode)) {
      currentRank = i + 1;
    }
    if (entry.sessionPlayerId === sessionPlayerId) {
      return entry.gamesPlayed > 0 ? currentRank : null;
    }
  }
  return null;
}

function computeDurationMinutes(startedAt: string, endedAt: string | null): number | null {
  if (!endedAt) return null;
  const startMs = Date.parse(startedAt);
  const endMs = Date.parse(endedAt);
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) {
    return null;
  }
  return Math.max(1, Math.round((endMs - startMs) / 60_000));
}

function selectVibeKey(params: {
  rank: number | null;
  gamesPlayed: number;
  wins: number;
  winRatePct: number;
  pointDiff: number;
  avgPointsPerMatch: number;
  longestWinStreak: number;
  clutchestWin: RecapMatchHighlight | null;
  maxGamesPlayedInSession: number;
  scheduleMode: ScheduleMode;
  americanoPoints: number | null;
}): RecapVibeKey | null {
  if (params.gamesPlayed <= 0) return null;
  if (params.rank === 1 && params.gamesPlayed >= 2) return 'mvp';
  if (params.longestWinStreak >= 3) return 'hot_streak';
  if (params.clutchestWin !== null && params.wins >= 1) return 'clutch';
  if (params.winRatePct >= 65 && params.pointDiff >= 10) return 'smash_machine';
  if (params.gamesPlayed >= params.maxGamesPlayedInSession && params.gamesPlayed >= 4) {
    return 'iron_lung';
  }
  if (
    params.avgPointsPerMatch >= 18 ||
    (params.scheduleMode === 'americano' && (params.americanoPoints ?? 0) >= 50)
  ) {
    return 'point_hunter';
  }
  return 'cardio_enjoyer';
}

export function computePlayerSessionRecap(
  snapshot: SessionSnapshotDto,
  sessionPlayerId: string,
): PlayerSessionRecap | null {
  const player = snapshot.players.find((p) => p.id === sessionPlayerId);
  if (!player) return null;

  const playerNames = new Map<string, string>();
  for (const p of snapshot.players) {
    playerNames.set(p.id, p.displayName);
  }

  // Chronological order: roundNumber ASC, courtNumber ASC (safe across standard & perCourtQueue)
  const sortedRounds = [...snapshot.rounds].sort((a, b) => a.roundNumber - b.roundNumber);
  const matches: RecapMatchItem[] = [];

  for (const round of sortedRounds) {
    const sortedMatches = [...round.matches].sort((a, b) => a.courtNumber - b.courtNumber);
    for (const m of sortedMatches) {
      if (m.status !== 'completed' || m.teamAScore === null || m.teamBScore === null) continue;
      const inA = m.teamA.includes(sessionPlayerId);
      const inB = !inA && m.teamB.includes(sessionPlayerId);
      if (!inA && !inB) continue;

      const pointsFor = inA ? m.teamAScore : m.teamBScore;
      const pointsAgainst = inA ? m.teamBScore : m.teamAScore;
      const margin = pointsFor - pointsAgainst;
      const outcome: RecapOutcome = margin > 0 ? 'W' : margin < 0 ? 'L' : 'D';

      const myTeam = inA ? m.teamA : m.teamB;
      const partnerId =
        snapshot.session.format === 'doubles'
          ? (myTeam.find((id) => id !== sessionPlayerId) ?? null)
          : null;

      matches.push({
        matchNumber: matches.length + 1,
        roundNumber: round.roundNumber,
        courtNumber: m.courtNumber,
        outcome,
        pointsFor,
        pointsAgainst,
        margin,
        partnerId,
      });
    }
  }

  let wins = 0;
  let losses = 0;
  let draws = 0;
  let pointsFor = 0;
  let pointsAgainst = 0;
  let longestWinStreak = 0;
  let runningWinStreak = 0;

  let biggestWin: RecapMatchHighlight | null = null;
  let clutchestWin: RecapMatchHighlight | null = null;

  const partnerAgg = new Map<
    string,
    { games: number; wins: number; pointDiff: number }
  >();

  for (const m of matches) {
    pointsFor += m.pointsFor;
    pointsAgainst += m.pointsAgainst;

    if (m.outcome === 'W') {
      wins += 1;
      runningWinStreak += 1;
      if (runningWinStreak > longestWinStreak) longestWinStreak = runningWinStreak;

      if (
        !biggestWin ||
        m.margin > biggestWin.margin ||
        (m.margin === biggestWin.margin && m.pointsFor > biggestWin.pointsFor) ||
        (m.margin === biggestWin.margin &&
          m.pointsFor === biggestWin.pointsFor &&
          m.roundNumber >= biggestWin.roundNumber)
      ) {
        biggestWin = {
          pointsFor: m.pointsFor,
          pointsAgainst: m.pointsAgainst,
          margin: m.margin,
          roundNumber: m.roundNumber,
          courtNumber: m.courtNumber,
        };
      }

      if (m.margin >= 1 && m.margin <= 2) {
        if (
          !clutchestWin ||
          m.margin < clutchestWin.margin ||
          (m.margin === clutchestWin.margin && m.pointsFor > clutchestWin.pointsFor) ||
          (m.margin === clutchestWin.margin &&
            m.pointsFor === clutchestWin.pointsFor &&
            m.roundNumber >= clutchestWin.roundNumber)
        ) {
          clutchestWin = {
            pointsFor: m.pointsFor,
            pointsAgainst: m.pointsAgainst,
            margin: m.margin,
            roundNumber: m.roundNumber,
            courtNumber: m.courtNumber,
          };
        }
      }
    } else if (m.outcome === 'L') {
      losses += 1;
      runningWinStreak = 0;
    } else {
      draws += 1;
      runningWinStreak = 0;
    }

    if (m.partnerId) {
      const prev = partnerAgg.get(m.partnerId) ?? { games: 0, wins: 0, pointDiff: 0 };
      prev.games += 1;
      if (m.outcome === 'W') prev.wins += 1;
      prev.pointDiff += m.margin;
      partnerAgg.set(m.partnerId, prev);
    }
  }

  let currentStreak: { type: RecapOutcome; count: number } | null = null;
  if (matches.length > 0) {
    const lastType = matches[matches.length - 1]!.outcome;
    let count = 0;
    for (let i = matches.length - 1; i >= 0; i--) {
      if (matches[i]!.outcome === lastType) count += 1;
      else break;
    }
    currentStreak = { type: lastType, count };
  }

  let bestPartner: RecapPartnerHighlight | null = null;
  if (snapshot.session.format === 'doubles' && partnerAgg.size > 0) {
    const candidates: RecapPartnerHighlight[] = [];
    for (const [partnerId, agg] of partnerAgg.entries()) {
      candidates.push({
        sessionPlayerId: partnerId,
        displayName: playerNames.get(partnerId) ?? '—',
        games: agg.games,
        wins: agg.wins,
        winRatePct: agg.games > 0 ? Math.round((agg.wins / agg.games) * 100) : 0,
        pointDiff: agg.pointDiff,
      });
    }
    candidates.sort((a, b) => {
      if (b.wins !== a.wins) return b.wins - a.wins;
      if (b.winRatePct !== a.winRatePct) return b.winRatePct - a.winRatePct;
      if (b.pointDiff !== a.pointDiff) return b.pointDiff - a.pointDiff;
      if (b.games !== a.games) return b.games - a.games;
      return a.displayName.localeCompare(b.displayName);
    });
    bestPartner = candidates[0] ?? null;
  }

  const gamesPlayed = matches.length;
  const winRatePct = gamesPlayed > 0 ? Math.round((wins / gamesPlayed) * 100) : 0;
  const pointDiff = pointsFor - pointsAgainst;
  const avgPointsPerMatch =
    gamesPlayed > 0 ? Math.round((pointsFor / gamesPlayed) * 10) / 10 : 0;
  const americanoPoints =
    snapshot.session.scheduleMode === 'americano' ? pointsFor : null;

  const rankedLeaderboard = snapshot.leaderboard.filter((e) => e.gamesPlayed > 0);
  const rank =
    gamesPlayed > 0
      ? computeStandardCompetitionRank(
          rankedLeaderboard,
          sessionPlayerId,
          snapshot.session.scheduleMode,
        )
      : null;
  const totalRankedPlayers = rankedLeaderboard.length;
  const maxGamesPlayedInSession = rankedLeaderboard.reduce(
    (max, e) => (e.gamesPlayed > max ? e.gamesPlayed : max),
    gamesPlayed,
  );

  const vibeKey = selectVibeKey({
    rank,
    gamesPlayed,
    wins,
    winRatePct,
    pointDiff,
    avgPointsPerMatch,
    longestWinStreak,
    clutchestWin,
    maxGamesPlayedInSession,
    scheduleMode: snapshot.session.scheduleMode,
    americanoPoints,
  });

  return {
    sessionPlayerId,
    displayName: player.displayName,
    rank,
    totalRankedPlayers,
    sessionTitle: snapshot.session.title,
    sessionDateIso: snapshot.session.startedAt,
    durationMinutes: computeDurationMinutes(
      snapshot.session.startedAt,
      snapshot.session.endedAt,
    ),
    format: snapshot.session.format,
    scheduleMode: snapshot.session.scheduleMode,
    perCourtQueue: snapshot.session.perCourtQueue,
    courtCount: snapshot.session.courtCount,
    gamesPlayed,
    wins,
    losses,
    draws,
    winRatePct,
    pointsFor,
    pointsAgainst,
    pointDiff,
    avgPointsPerMatch,
    americanoPoints,
    matches,
    longestWinStreak,
    currentStreak,
    bestPartner,
    biggestWin,
    clutchestWin,
    vibeKey,
  };
}

export function sanitizeRecapFilename(
  playerName: string,
  style: RecapStyleId,
  background: RecapBackgroundMode,
): string {
  const normalized = playerName
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
    .replace(/-+$/g, '');

  const slug = normalized.length > 0 ? normalized : 'player';
  return `brm-recap-${slug}-${style}-${background}.png`;
}
