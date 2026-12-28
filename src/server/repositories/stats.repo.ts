import { computeMatchOutcome } from '../../shared/scoring/padel-tourney.js';
import { parseScoringConfigJson } from '../../shared/sports.js';
import type {
  AllTimeLeaderboardEntry,
  Gender,
  PadelTournamentConfig,
  ScheduleMode,
  ScoringMode,
  SessionFormat,
  SessionLeaderboardEntry,
  SessionPlayerStatus,
  Sport,
  TournamentScoreDetail,
} from '../../shared/types.js';
import type { DbAdapter, SqlParam } from '../db/adapter.js';

interface SessionMetaRow {
  sport: Sport;
  schedule_mode: 'round_by_round' | 'full_schedule' | 'americano';
  is_mexicano: number;
  scoring_mode: ScoringMode;
  scoring_config_json: string;
}

interface SessionPlayerInfoRow {
  id: string;
  player_id: string | null;
  display_name: string;
  status: SessionPlayerStatus;
}

interface SessionCompletedMatchRow {
  team_a_p1_id: string;
  team_a_p2_id: string | null;
  team_b_p1_id: string;
  team_b_p2_id: string | null;
  team_a_score: number;
  team_b_score: number;
  score_detail_json: string | null;
}

interface AllTimeLeaderboardRow {
  player_id: string;
  club_id: string | null;
  name: string;
  gender: Gender | null;
  skill_level: number;
  sessions: number;
  games: number;
  wins: number;
  draws: number;
  losses: number;
  points_for: number;
  points_against: number;
  americano_points: number;
}

interface AllTimeTournamentMatchRow {
  scoring_config_json: string;
  team_a_score: number;
  team_b_score: number;
  score_detail_json: string | null;
  team_a_p1_player_id: string | null;
  team_a_p2_player_id: string | null;
  team_b_p1_player_id: string | null;
  team_b_p2_player_id: string | null;
}

function parseScoreDetailSafe(json: string | null): TournamentScoreDetail | null {
  if (!json) return null;
  try {
    return JSON.parse(json) as TournamentScoreDetail;
  } catch {
    return null;
  }
}

function computeTournamentTallies(
  scoreDetailJson: string | null,
  teamAScore: number,
  teamBScore: number,
  config: PadelTournamentConfig,
): { setsA: number; setsB: number; gamesA: number; gamesB: number } {
  const detail = parseScoreDetailSafe(scoreDetailJson);
  if (detail) {
    const outcome = computeMatchOutcome(detail, config);
    return {
      setsA: outcome.setsA,
      setsB: outcome.setsB,
      gamesA: outcome.gamesA,
      gamesB: outcome.gamesB,
    };
  }
  if (config.matchFormat === 'best_of_3') {
    return {
      setsA: teamAScore,
      setsB: teamBScore,
      gamesA: 0,
      gamesB: 0,
    };
  }
  return {
    setsA: teamAScore > teamBScore ? 1 : 0,
    setsB: teamBScore > teamAScore ? 1 : 0,
    gamesA: teamAScore,
    gamesB: teamBScore,
  };
}

export class StatsRepository {
  constructor(private readonly db: DbAdapter) {}

  async getSessionLeaderboard(
    sessionId: string,
    scheduleMode?: ScheduleMode,
  ): Promise<SessionLeaderboardEntry[]> {
    const [sessionRow, players, matches] = await Promise.all([
      this.db.queryOne<SessionMetaRow>(
        `SELECT sport, schedule_mode, is_mexicano, scoring_mode, scoring_config_json
         FROM sessions
         WHERE id = ?`,
        [sessionId],
      ),
      this.db.query<SessionPlayerInfoRow>(
        `SELECT id, player_id, display_name, status
         FROM session_players
         WHERE session_id = ?`,
        [sessionId],
      ),
      this.db.query<SessionCompletedMatchRow>(
        `SELECT m.team_a_p1_id, m.team_a_p2_id, m.team_b_p1_id, m.team_b_p2_id,
                m.team_a_score, m.team_b_score, m.score_detail_json
         FROM matches m
         JOIN rounds r ON r.id = m.round_id
         WHERE r.session_id = ? AND m.status = 'completed'
           AND m.team_a_score IS NOT NULL AND m.team_b_score IS NOT NULL`,
        [sessionId],
      ),
    ]);

    const effectiveScheduleMode: ScheduleMode = sessionRow
      ? sessionRow.schedule_mode === 'americano' && Number(sessionRow.is_mexicano) === 1
        ? 'mexicano'
        : sessionRow.schedule_mode
      : (scheduleMode ?? 'round_by_round');
    const scoringMode: ScoringMode = sessionRow?.scoring_mode ?? 'badminton_rally';
    const isTournament = scoringMode === 'padel_tournament';
    const tournamentConfig: PadelTournamentConfig | null = isTournament
      ? (parseScoringConfigJson(
          'padel_tournament',
          sessionRow?.scoring_config_json,
        ) as PadelTournamentConfig)
      : null;

    const playerById = new Map<string, SessionPlayerInfoRow>();
    for (const p of players) {
      playerById.set(p.id, p);
    }

    interface Acc {
      gamesPlayed: number;
      wins: number;
      draws: number;
      losses: number;
      pointsFor: number;
      pointsAgainst: number;
      americanoPoints: number;
      setsWon: number;
      setsLost: number;
      gamesWon: number;
      gamesLost: number;
    }

    const statsMap = new Map<string, Acc>();
    const ensure = (spId: string): Acc => {
      let acc = statsMap.get(spId);
      if (!acc) {
        acc = {
          gamesPlayed: 0,
          wins: 0,
          draws: 0,
          losses: 0,
          pointsFor: 0,
          pointsAgainst: 0,
          americanoPoints: 0,
          setsWon: 0,
          setsLost: 0,
          gamesWon: 0,
          gamesLost: 0,
        };
        statsMap.set(spId, acc);
      }
      return acc;
    };

    for (const m of matches) {
      const scoreA = Number(m.team_a_score);
      const scoreB = Number(m.team_b_score);
      const teamAIds = [m.team_a_p1_id, m.team_a_p2_id].filter((id): id is string => id !== null);
      const teamBIds = [m.team_b_p1_id, m.team_b_p2_id].filter((id): id is string => id !== null);

      const tourney = tournamentConfig
        ? computeTournamentTallies(m.score_detail_json, scoreA, scoreB, tournamentConfig)
        : null;

      for (const spId of teamAIds) {
        if (!playerById.has(spId)) continue;
        const acc = ensure(spId);
        acc.gamesPlayed += 1;
        if (scoreA > scoreB) acc.wins += 1;
        else if (scoreA < scoreB) acc.losses += 1;
        else acc.draws += 1;
        acc.pointsFor += scoreA;
        acc.pointsAgainst += scoreB;
        acc.americanoPoints += scoreA;
        if (tourney) {
          acc.setsWon += tourney.setsA;
          acc.setsLost += tourney.setsB;
          acc.gamesWon += tourney.gamesA;
          acc.gamesLost += tourney.gamesB;
        }
      }

      for (const spId of teamBIds) {
        if (!playerById.has(spId)) continue;
        const acc = ensure(spId);
        acc.gamesPlayed += 1;
        if (scoreB > scoreA) acc.wins += 1;
        else if (scoreB < scoreA) acc.losses += 1;
        else acc.draws += 1;
        acc.pointsFor += scoreB;
        acc.pointsAgainst += scoreA;
        acc.americanoPoints += scoreB;
        if (tourney) {
          acc.setsWon += tourney.setsB;
          acc.setsLost += tourney.setsA;
          acc.gamesWon += tourney.gamesB;
          acc.gamesLost += tourney.gamesA;
        }
      }
    }

    const entries: SessionLeaderboardEntry[] = [];
    for (const [spId, acc] of statsMap.entries()) {
      const p = playerById.get(spId);
      if (!p) continue;
      const entry: SessionLeaderboardEntry = {
        sessionPlayerId: p.id,
        playerId: p.player_id,
        displayName: p.display_name,
        status: p.status,
        gamesPlayed: acc.gamesPlayed,
        wins: acc.wins,
        draws: acc.draws,
        losses: acc.losses,
        pointsFor: acc.pointsFor,
        pointsAgainst: acc.pointsAgainst,
        pointDiff: acc.pointsFor - acc.pointsAgainst,
        americanoPoints: acc.americanoPoints,
      };
      if (isTournament) {
        entry.setsWon = acc.setsWon;
        entry.setsLost = acc.setsLost;
        entry.setDiff = acc.setsWon - acc.setsLost;
        entry.gamesWon = acc.gamesWon;
        entry.gamesLost = acc.gamesLost;
        entry.gameDiff = acc.gamesWon - acc.gamesLost;
      }
      entries.push(entry);
    }

    if (isTournament) {
      entries.sort((a, b) => {
        if (b.wins !== a.wins) return b.wins - a.wins;
        const setDiffDelta = (b.setDiff ?? 0) - (a.setDiff ?? 0);
        if (setDiffDelta !== 0) return setDiffDelta;
        const gameDiffDelta = (b.gameDiff ?? 0) - (a.gameDiff ?? 0);
        if (gameDiffDelta !== 0) return gameDiffDelta;
        const gamesWonDelta = (b.gamesWon ?? 0) - (a.gamesWon ?? 0);
        if (gamesWonDelta !== 0) return gamesWonDelta;
        return a.displayName.localeCompare(b.displayName);
      });
    } else if (effectiveScheduleMode === 'americano' || effectiveScheduleMode === 'mexicano') {
      entries.sort((a, b) => {
        if (b.americanoPoints !== a.americanoPoints) return b.americanoPoints - a.americanoPoints;
        if (b.pointDiff !== a.pointDiff) return b.pointDiff - a.pointDiff;
        if (b.wins !== a.wins) return b.wins - a.wins;
        if (b.draws !== a.draws) return b.draws - a.draws;
        return a.displayName.localeCompare(b.displayName);
      });
    } else if (scoringMode === 'padel_social') {
      entries.sort((a, b) => {
        if (b.wins !== a.wins) return b.wins - a.wins;
        if (b.draws !== a.draws) return b.draws - a.draws;
        if (b.pointDiff !== a.pointDiff) return b.pointDiff - a.pointDiff;
        if (b.pointsFor !== a.pointsFor) return b.pointsFor - a.pointsFor;
        return a.displayName.localeCompare(b.displayName);
      });
    } else {
      entries.sort((a, b) => {
        if (b.wins !== a.wins) return b.wins - a.wins;
        if (b.pointDiff !== a.pointDiff) return b.pointDiff - a.pointDiff;
        if (b.pointsFor !== a.pointsFor) return b.pointsFor - a.pointsFor;
        return a.displayName.localeCompare(b.displayName);
      });
    }

    return entries;
  }

  async getAllTimeLeaderboard(filters: {
    clubId?: string;
    format?: SessionFormat | 'all';
    sport?: Sport | 'all';
  }): Promise<AllTimeLeaderboardEntry[]> {
    const filterClauses: string[] = [];
    const filterParams: SqlParam[] = [];

    if (filters.clubId) {
      filterClauses.push('p.club_id = ?');
      filterParams.push(filters.clubId);
    }
    if (filters.format && filters.format !== 'all') {
      filterClauses.push('s.format = ?');
      filterParams.push(filters.format);
    }
    if (filters.sport && filters.sport !== 'all') {
      filterClauses.push('s.sport = ?');
      filterParams.push(filters.sport);
    }

    const whereSuffix = filterClauses.length > 0 ? `AND ${filterClauses.join(' AND ')}` : '';

    const rows = await this.db.query<AllTimeLeaderboardRow>(
      `WITH match_appearances AS (
        SELECT
          r.session_id AS session_id,
          s.format AS format,
          s.schedule_mode AS schedule_mode,
          m.team_a_p1_id AS sp_id,
          CASE WHEN m.team_a_score > m.team_b_score THEN 1 ELSE 0 END AS win,
          CASE WHEN m.team_a_score = m.team_b_score THEN 1 ELSE 0 END AS draw,
          CASE WHEN m.team_a_score < m.team_b_score THEN 1 ELSE 0 END AS loss,
          m.team_a_score AS pf,
          m.team_b_score AS pa,
          CASE WHEN s.schedule_mode = 'americano' THEN m.team_a_score ELSE 0 END AS am_pts
        FROM matches m
        JOIN rounds r ON r.id = m.round_id
        JOIN sessions s ON s.id = r.session_id
        WHERE m.status = 'completed'
          AND m.team_a_score IS NOT NULL AND m.team_b_score IS NOT NULL

        UNION ALL

        SELECT
          r.session_id AS session_id,
          s.format AS format,
          s.schedule_mode AS schedule_mode,
          m.team_a_p2_id AS sp_id,
          CASE WHEN m.team_a_score > m.team_b_score THEN 1 ELSE 0 END AS win,
          CASE WHEN m.team_a_score = m.team_b_score THEN 1 ELSE 0 END AS draw,
          CASE WHEN m.team_a_score < m.team_b_score THEN 1 ELSE 0 END AS loss,
          m.team_a_score AS pf,
          m.team_b_score AS pa,
          CASE WHEN s.schedule_mode = 'americano' THEN m.team_a_score ELSE 0 END AS am_pts
        FROM matches m
        JOIN rounds r ON r.id = m.round_id
        JOIN sessions s ON s.id = r.session_id
        WHERE m.status = 'completed'
          AND m.team_a_p2_id IS NOT NULL
          AND m.team_a_score IS NOT NULL AND m.team_b_score IS NOT NULL

        UNION ALL

        SELECT
          r.session_id AS session_id,
          s.format AS format,
          s.schedule_mode AS schedule_mode,
          m.team_b_p1_id AS sp_id,
          CASE WHEN m.team_b_score > m.team_a_score THEN 1 ELSE 0 END AS win,
          CASE WHEN m.team_b_score = m.team_a_score THEN 1 ELSE 0 END AS draw,
          CASE WHEN m.team_b_score < m.team_a_score THEN 1 ELSE 0 END AS loss,
          m.team_b_score AS pf,
          m.team_a_score AS pa,
          CASE WHEN s.schedule_mode = 'americano' THEN m.team_b_score ELSE 0 END AS am_pts
        FROM matches m
        JOIN rounds r ON r.id = m.round_id
        JOIN sessions s ON s.id = r.session_id
        WHERE m.status = 'completed'
          AND m.team_a_score IS NOT NULL AND m.team_b_score IS NOT NULL

        UNION ALL

        SELECT
          r.session_id AS session_id,
          s.format AS format,
          s.schedule_mode AS schedule_mode,
          m.team_b_p2_id AS sp_id,
          CASE WHEN m.team_b_score > m.team_a_score THEN 1 ELSE 0 END AS win,
          CASE WHEN m.team_b_score = m.team_a_score THEN 1 ELSE 0 END AS draw,
          CASE WHEN m.team_b_score < m.team_a_score THEN 1 ELSE 0 END AS loss,
          m.team_b_score AS pf,
          m.team_a_score AS pa,
          CASE WHEN s.schedule_mode = 'americano' THEN m.team_b_score ELSE 0 END AS am_pts
        FROM matches m
        JOIN rounds r ON r.id = m.round_id
        JOIN sessions s ON s.id = r.session_id
        WHERE m.status = 'completed'
          AND m.team_b_p2_id IS NOT NULL
          AND m.team_a_score IS NOT NULL AND m.team_b_score IS NOT NULL
      )
      SELECT
        p.id AS player_id,
        p.club_id AS club_id,
        p.name AS name,
        p.gender AS gender,
        p.skill_level AS skill_level,
        COUNT(DISTINCT ma.session_id) AS sessions,
        COUNT(*) AS games,
        SUM(ma.win) AS wins,
        SUM(ma.draw) AS draws,
        SUM(ma.loss) AS losses,
        SUM(ma.pf) AS points_for,
        SUM(ma.pa) AS points_against,
        SUM(ma.am_pts) AS americano_points
      FROM match_appearances ma
      JOIN session_players sp ON sp.id = ma.sp_id
      JOIN players p ON p.id = sp.player_id
      JOIN sessions s ON s.id = ma.session_id
      WHERE sp.player_id IS NOT NULL
      ${whereSuffix}
      GROUP BY p.id`,
      filterParams,
    );

    const padelTourneyStats = new Map<
      string,
      { setsWon: number; setsLost: number; gamesWon: number; gamesLost: number }
    >();

    if (filters.sport === 'padel') {
      const tourneyClauses: string[] = [
        "m.status = 'completed'",
        'm.team_a_score IS NOT NULL',
        'm.team_b_score IS NOT NULL',
        "s.sport = 'padel'",
        "s.scoring_mode = 'padel_tournament'",
      ];
      const tourneyParams: SqlParam[] = [];
      if (filters.format && filters.format !== 'all') {
        tourneyClauses.push('s.format = ?');
        tourneyParams.push(filters.format);
      }

      const tourneyMatches = await this.db.query<AllTimeTournamentMatchRow>(
        `SELECT
           s.scoring_config_json,
           m.team_a_score,
           m.team_b_score,
           m.score_detail_json,
           sp_a1.player_id AS team_a_p1_player_id,
           sp_a2.player_id AS team_a_p2_player_id,
           sp_b1.player_id AS team_b_p1_player_id,
           sp_b2.player_id AS team_b_p2_player_id
         FROM matches m
         JOIN rounds r ON r.id = m.round_id
         JOIN sessions s ON s.id = r.session_id
         LEFT JOIN session_players sp_a1 ON sp_a1.id = m.team_a_p1_id
         LEFT JOIN session_players sp_a2 ON sp_a2.id = m.team_a_p2_id
         LEFT JOIN session_players sp_b1 ON sp_b1.id = m.team_b_p1_id
         LEFT JOIN session_players sp_b2 ON sp_b2.id = m.team_b_p2_id
         WHERE ${tourneyClauses.join(' AND ')}`,
        tourneyParams,
      );

      const addTourney = (
        playerId: string | null,
        setsWon: number,
        setsLost: number,
        gamesWon: number,
        gamesLost: number,
      ): void => {
        if (!playerId) return;
        let cur = padelTourneyStats.get(playerId);
        if (!cur) {
          cur = { setsWon: 0, setsLost: 0, gamesWon: 0, gamesLost: 0 };
          padelTourneyStats.set(playerId, cur);
        }
        cur.setsWon += setsWon;
        cur.setsLost += setsLost;
        cur.gamesWon += gamesWon;
        cur.gamesLost += gamesLost;
      };

      for (const tm of tourneyMatches) {
        const config = parseScoringConfigJson(
          'padel_tournament',
          tm.scoring_config_json,
        ) as PadelTournamentConfig;
        const tallies = computeTournamentTallies(
          tm.score_detail_json,
          Number(tm.team_a_score),
          Number(tm.team_b_score),
          config,
        );
        addTourney(
          tm.team_a_p1_player_id,
          tallies.setsA,
          tallies.setsB,
          tallies.gamesA,
          tallies.gamesB,
        );
        addTourney(
          tm.team_a_p2_player_id,
          tallies.setsA,
          tallies.setsB,
          tallies.gamesA,
          tallies.gamesB,
        );
        addTourney(
          tm.team_b_p1_player_id,
          tallies.setsB,
          tallies.setsA,
          tallies.gamesB,
          tallies.gamesA,
        );
        addTourney(
          tm.team_b_p2_player_id,
          tallies.setsB,
          tallies.setsA,
          tallies.gamesB,
          tallies.gamesA,
        );
      }
    }

    const entries: AllTimeLeaderboardEntry[] = rows.map((r) => {
      const games = Number(r.games);
      const wins = Number(r.wins);
      const draws = Number(r.draws);
      const losses = Number(r.losses);
      const pointsFor = Number(r.points_for);
      const pointsAgainst = Number(r.points_against);
      const entry: AllTimeLeaderboardEntry = {
        playerId: r.player_id,
        clubId: r.club_id,
        name: r.name,
        gender: r.gender,
        skillLevel: Number(r.skill_level),
        sessions: Number(r.sessions),
        games,
        wins,
        draws,
        losses,
        winPct: games > 0 ? Math.round((wins / games) * 1000) / 10 : 0,
        pointsFor,
        pointsAgainst,
        pointDiff: pointsFor - pointsAgainst,
        americanoPoints: Number(r.americano_points),
      };
      if (filters.sport === 'padel') {
        const ts = padelTourneyStats.get(r.player_id) ?? {
          setsWon: 0,
          setsLost: 0,
          gamesWon: 0,
          gamesLost: 0,
        };
        entry.setsWon = ts.setsWon;
        entry.setsLost = ts.setsLost;
        entry.setDiff = ts.setsWon - ts.setsLost;
        entry.gamesWon = ts.gamesWon;
        entry.gamesLost = ts.gamesLost;
        entry.gameDiff = ts.gamesWon - ts.gamesLost;
      }
      return entry;
    });

    entries.sort((a, b) => {
      if (b.wins !== a.wins) return b.wins - a.wins;
      if (b.pointDiff !== a.pointDiff) return b.pointDiff - a.pointDiff;
      if (b.pointsFor !== a.pointsFor) return b.pointsFor - a.pointsFor;
      return a.name.localeCompare(b.name);
    });

    return entries;
  }
}
