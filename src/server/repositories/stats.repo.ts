import type {
  AllTimeLeaderboardEntry,
  Gender,
  ScheduleMode,
  SessionFormat,
  SessionLeaderboardEntry,
  SessionPlayerStatus,
} from '../../shared/types.js';
import type { DbAdapter, SqlParam } from '../db/adapter.js';

interface SessionLeaderboardRow {
  session_player_id: string;
  player_id: string | null;
  display_name: string;
  status: SessionPlayerStatus;
  games_played: number;
  wins: number;
  losses: number;
  points_for: number;
  points_against: number;
  americano_points: number;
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
  losses: number;
  points_for: number;
  points_against: number;
  americano_points: number;
}

export class StatsRepository {
  constructor(private readonly db: DbAdapter) {}

  async getSessionLeaderboard(
    sessionId: string,
    scheduleMode: ScheduleMode,
  ): Promise<SessionLeaderboardEntry[]> {
    const rows = await this.db.query<SessionLeaderboardRow>(
      `WITH player_match_stats AS (
        SELECT
          m.team_a_p1_id AS sp_id,
          CASE WHEN m.team_a_score > m.team_b_score THEN 1 ELSE 0 END AS win,
          CASE WHEN m.team_a_score < m.team_b_score THEN 1 ELSE 0 END AS loss,
          m.team_a_score AS pf,
          m.team_b_score AS pa
        FROM matches m
        JOIN rounds r ON r.id = m.round_id
        WHERE r.session_id = ? AND m.status = 'completed'
          AND m.team_a_score IS NOT NULL AND m.team_b_score IS NOT NULL

        UNION ALL

        SELECT
          m.team_a_p2_id AS sp_id,
          CASE WHEN m.team_a_score > m.team_b_score THEN 1 ELSE 0 END AS win,
          CASE WHEN m.team_a_score < m.team_b_score THEN 1 ELSE 0 END AS loss,
          m.team_a_score AS pf,
          m.team_b_score AS pa
        FROM matches m
        JOIN rounds r ON r.id = m.round_id
        WHERE r.session_id = ? AND m.status = 'completed'
          AND m.team_a_p2_id IS NOT NULL
          AND m.team_a_score IS NOT NULL AND m.team_b_score IS NOT NULL

        UNION ALL

        SELECT
          m.team_b_p1_id AS sp_id,
          CASE WHEN m.team_b_score > m.team_a_score THEN 1 ELSE 0 END AS win,
          CASE WHEN m.team_b_score < m.team_a_score THEN 1 ELSE 0 END AS loss,
          m.team_b_score AS pf,
          m.team_a_score AS pa
        FROM matches m
        JOIN rounds r ON r.id = m.round_id
        WHERE r.session_id = ? AND m.status = 'completed'
          AND m.team_a_score IS NOT NULL AND m.team_b_score IS NOT NULL

        UNION ALL

        SELECT
          m.team_b_p2_id AS sp_id,
          CASE WHEN m.team_b_score > m.team_a_score THEN 1 ELSE 0 END AS win,
          CASE WHEN m.team_b_score < m.team_a_score THEN 1 ELSE 0 END AS loss,
          m.team_b_score AS pf,
          m.team_a_score AS pa
        FROM matches m
        JOIN rounds r ON r.id = m.round_id
        WHERE r.session_id = ? AND m.status = 'completed'
          AND m.team_b_p2_id IS NOT NULL
          AND m.team_a_score IS NOT NULL AND m.team_b_score IS NOT NULL
      )
      SELECT
        sp.id AS session_player_id,
        sp.player_id AS player_id,
        sp.display_name AS display_name,
        sp.status AS status,
        COUNT(pms.sp_id) AS games_played,
        SUM(pms.win) AS wins,
        SUM(pms.loss) AS losses,
        SUM(pms.pf) AS points_for,
        SUM(pms.pa) AS points_against,
        SUM(pms.pf) AS americano_points
      FROM session_players sp
      JOIN player_match_stats pms ON pms.sp_id = sp.id
      WHERE sp.session_id = ?
      GROUP BY sp.id`,
      [sessionId, sessionId, sessionId, sessionId, sessionId],
    );

    const entries: SessionLeaderboardEntry[] = rows.map((r) => {
      const pointsFor = Number(r.points_for);
      const pointsAgainst = Number(r.points_against);
      return {
        sessionPlayerId: r.session_player_id,
        playerId: r.player_id,
        displayName: r.display_name,
        status: r.status,
        gamesPlayed: Number(r.games_played),
        wins: Number(r.wins),
        losses: Number(r.losses),
        pointsFor,
        pointsAgainst,
        pointDiff: pointsFor - pointsAgainst,
        americanoPoints: Number(r.americano_points),
      };
    });

    if (scheduleMode === 'americano') {
      entries.sort((a, b) => {
        if (b.americanoPoints !== a.americanoPoints) return b.americanoPoints - a.americanoPoints;
        if (b.pointDiff !== a.pointDiff) return b.pointDiff - a.pointDiff;
        if (b.wins !== a.wins) return b.wins - a.wins;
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

    const whereSuffix = filterClauses.length > 0 ? `AND ${filterClauses.join(' AND ')}` : '';

    const rows = await this.db.query<AllTimeLeaderboardRow>(
      `WITH match_appearances AS (
        SELECT
          r.session_id AS session_id,
          s.format AS format,
          s.schedule_mode AS schedule_mode,
          m.team_a_p1_id AS sp_id,
          CASE WHEN m.team_a_score > m.team_b_score THEN 1 ELSE 0 END AS win,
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

    const entries: AllTimeLeaderboardEntry[] = rows.map((r) => {
      const games = Number(r.games);
      const wins = Number(r.wins);
      const losses = Number(r.losses);
      const pointsFor = Number(r.points_for);
      const pointsAgainst = Number(r.points_against);
      return {
        playerId: r.player_id,
        clubId: r.club_id,
        name: r.name,
        gender: r.gender,
        skillLevel: Number(r.skill_level),
        sessions: Number(r.sessions),
        games,
        wins,
        losses,
        winPct: games > 0 ? Math.round((wins / games) * 1000) / 10 : 0,
        pointsFor,
        pointsAgainst,
        pointDiff: pointsFor - pointsAgainst,
        americanoPoints: Number(r.americano_points),
      };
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
