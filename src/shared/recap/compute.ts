import type {
  ScheduleMode,
  ScoringMode,
  SessionLeaderboardEntry,
  SessionSnapshotDto,
  TournamentScoreDetail,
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

function isDynamicPointsSchedule(scheduleMode: ScheduleMode): boolean {
  return scheduleMode === 'americano' || scheduleMode === 'mexicano';
}

function sameStandingKeys(
  a: SessionLeaderboardEntry,
  b: SessionLeaderboardEntry,
  scheduleMode: ScheduleMode,
  scoringMode: ScoringMode,
): boolean {
  if (scoringMode === 'padel_tournament') {
    return (
      a.wins === b.wins &&
      (a.setDiff ?? 0) === (b.setDiff ?? 0) &&
      (a.gameDiff ?? 0) === (b.gameDiff ?? 0) &&
      (a.gamesWon ?? 0) === (b.gamesWon ?? 0)
    );
  }
  if (isDynamicPointsSchedule(scheduleMode)) {
    return (
      a.americanoPoints === b.americanoPoints &&
      a.pointDiff === b.pointDiff &&
      a.wins === b.wins &&
      a.draws === b.draws
    );
  }
  return (
    a.wins === b.wins &&
    a.draws === b.draws &&
    a.pointDiff === b.pointDiff &&
    a.pointsFor === b.pointsFor
  );
}

function computeStandardCompetitionRank(
  leaderboard: SessionLeaderboardEntry[],
  sessionPlayerId: string,
  scheduleMode: ScheduleMode,
  scoringMode: ScoringMode,
): number | null {
  let currentRank = 1;
  for (let i = 0; i < leaderboard.length; i++) {
    const entry = leaderboard[i]!;
    if (i > 0 && !sameStandingKeys(leaderboard[i - 1]!, entry, scheduleMode, scoringMode)) {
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
    (isDynamicPointsSchedule(params.scheduleMode) && (params.americanoPoints ?? 0) >= 50)
  ) {
    return 'point_hunter';
  }
  return 'cardio_enjoyer';
}

function extractTourneyMatchStats(
  detail: TournamentScoreDetail | null,
  inA: boolean,
): {
  setsWon: number;
  setsLost: number;
  gamesWon: number;
  gamesLost: number;
  clutchTier: number | null; // 1 = tiebreak/superTB, 2 = 2-game margin (7-5 / 6-4)
  clutchScoreLabel: string | null;
} {
  if (!detail || !Array.isArray(detail.sets) || detail.sets.length === 0) {
    return {
      setsWon: 0,
      setsLost: 0,
      gamesWon: 0,
      gamesLost: 0,
      clutchTier: null,
      clutchScoreLabel: null,
    };
  }

  let setsWon = 0;
  let setsLost = 0;
  let gamesWon = 0;
  let gamesLost = 0;
  let clutchTier: number | null = null;
  let clutchScoreLabel: string | null = null;

  for (const s of detail.sets) {
    const myG = inA ? s.gamesA : s.gamesB;
    const oppG = inA ? s.gamesB : s.gamesA;
    gamesWon += myG;
    gamesLost += oppG;
    if (s.isComplete) {
      const wonSet = (inA && s.winner === 'A') || (!inA && s.winner === 'B');
      if (wonSet) {
        setsWon += 1;
        const isTiebreakWin =
          s.isSuperTiebreak || (myG === 7 && oppG === 6) || (myG === 5 && oppG === 4);
        const isTwoGameWin = (myG === 7 && oppG === 5) || (myG === 6 && oppG === 4);
        if (isTiebreakWin) {
          clutchTier = 1;
          clutchScoreLabel = s.isSuperTiebreak
            ? `${inA ? (s.tiebreakA ?? 10) : (s.tiebreakB ?? 10)}-${inA ? (s.tiebreakB ?? 0) : (s.tiebreakA ?? 0)}`
            : `${myG}-${oppG}`;
        } else if (isTwoGameWin && clutchTier === null) {
          clutchTier = 2;
          clutchScoreLabel = `${myG}-${oppG}`;
        }
      } else if (s.winner !== null) {
        setsLost += 1;
      }
    }
  }

  return { setsWon, setsLost, gamesWon, gamesLost, clutchTier, clutchScoreLabel };
}

export function computePlayerSessionRecap(
  snapshot: SessionSnapshotDto,
  sessionPlayerId: string,
): PlayerSessionRecap | null {
  const player = snapshot.players.find((p) => p.id === sessionPlayerId);
  if (!player) return null;

  const sport = snapshot.session.sport ?? 'badminton';
  const scoringMode = snapshot.session.scoringMode ?? 'badminton_rally';
  const isTourney = scoringMode === 'padel_tournament';

  const playerNames = new Map<string, string>();
  for (const p of snapshot.players) {
    playerNames.set(p.id, p.displayName);
  }

  // Chronological order: roundNumber ASC, courtNumber ASC (safe across standard & perCourtQueue)
  const sortedRounds = [...snapshot.rounds].sort((a, b) => a.roundNumber - b.roundNumber);
  const matches: RecapMatchItem[] = [];
  const matchTourneyMeta = new Map<
    number,
    { gameMargin: number; clutchTier: number | null; clutchScoreLabel: string | null }
  >();

  let totalSetsWon = 0;
  let totalSetsLost = 0;
  let totalGamesWon = 0;
  let totalGamesLost = 0;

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

      let setScoreLabel: string | undefined;
      const matchNumber = matches.length + 1;
      if (isTourney) {
        setScoreLabel = `${pointsFor}-${pointsAgainst}`;
        const tStats = extractTourneyMatchStats(m.scoreDetail, inA);
        totalSetsWon += tStats.setsWon;
        totalSetsLost += tStats.setsLost;
        totalGamesWon += tStats.gamesWon;
        totalGamesLost += tStats.gamesLost;
        matchTourneyMeta.set(matchNumber, {
          gameMargin: tStats.gamesWon - tStats.gamesLost,
          clutchTier: tStats.clutchTier,
          clutchScoreLabel: tStats.clutchScoreLabel,
        });
      }

      matches.push({
        matchNumber,
        roundNumber: round.roundNumber,
        courtNumber: m.courtNumber,
        outcome,
        pointsFor,
        pointsAgainst,
        margin,
        partnerId,
        ...(setScoreLabel ? { setScoreLabel } : {}),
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
  let biggestWinMetric = -Infinity;
  let clutchestWin: RecapMatchHighlight | null = null;
  let clutchestTier = Infinity;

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

      const tMeta = isTourney ? matchTourneyMeta.get(m.matchNumber) : undefined;
      const winMetric = isTourney ? (tMeta?.gameMargin ?? m.margin) : m.margin;

      if (
        !biggestWin ||
        winMetric > biggestWinMetric ||
        (winMetric === biggestWinMetric && m.pointsFor > biggestWin.pointsFor) ||
        (winMetric === biggestWinMetric &&
          m.pointsFor === biggestWin.pointsFor &&
          m.roundNumber >= biggestWin.roundNumber)
      ) {
        biggestWinMetric = winMetric;
        biggestWin = {
          pointsFor: m.pointsFor,
          pointsAgainst: m.pointsAgainst,
          margin: winMetric,
          roundNumber: m.roundNumber,
          courtNumber: m.courtNumber,
          ...(m.setScoreLabel ? { scoreLabel: m.setScoreLabel } : {}),
        };
      }

      if (isTourney) {
        const tier = tMeta?.clutchTier ?? (m.margin >= 1 && m.margin <= 2 ? 2 : null);
        if (tier !== null) {
          if (
            !clutchestWin ||
            tier < clutchestTier ||
            (tier === clutchestTier && m.roundNumber >= clutchestWin.roundNumber)
          ) {
            clutchestTier = tier;
            clutchestWin = {
              pointsFor: m.pointsFor,
              pointsAgainst: m.pointsAgainst,
              margin: m.margin,
              roundNumber: m.roundNumber,
              courtNumber: m.courtNumber,
              scoreLabel: tMeta?.clutchScoreLabel ?? m.setScoreLabel,
            };
          }
        }
      } else if (m.margin >= 1 && m.margin <= 2) {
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
    isDynamicPointsSchedule(snapshot.session.scheduleMode) && !isTourney ? pointsFor : null;

  const rankedLeaderboard = snapshot.leaderboard.filter((e) => e.gamesPlayed > 0);
  const rank =
    gamesPlayed > 0
      ? computeStandardCompetitionRank(
          rankedLeaderboard,
          sessionPlayerId,
          snapshot.session.scheduleMode,
          scoringMode,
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
    pointDiff: isTourney ? totalGamesWon - totalGamesLost : pointDiff,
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
    sport,
    scoringMode,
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
    ...(isTourney
      ? {
          setsWon: totalSetsWon,
          setsLost: totalSetsLost,
          setDiff: totalSetsWon - totalSetsLost,
          gamesWon: totalGamesWon,
          gamesLost: totalGamesLost,
          gameDiff: totalGamesWon - totalGamesLost,
        }
      : {}),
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
  return `courtmatch-recap-${slug}-${style}-${background}.png`;
}
