import {
  getSportConfig,
  parseScoringConfigJson,
  serializeScoringConfig,
} from '../../shared/sports.js';
import {
  AppError,
  type AddSessionPlayerInput,
  type CreateSessionInput,
  type Gender,
  type GenderRule,
  type GeneratedRound,
  type ScheduleMode,
  type ScoringMode,
  type SessionDto,
  type SessionFormat,
  type SessionListItemDto,
  type SessionPlayerDto,
  type SessionPlayerStatus,
  type SessionStatus,
  type Sport,
  type UpdateSessionInput,
  type UpdateSessionPlayerInput,
} from '../../shared/types.js';
import type { DbAdapter, SqlParam, SqlStatement } from '../db/adapter.js';
import { buildInsertRoundStatements } from './rounds.repo.js';

interface SessionRow {
  id: string;
  club_id: string | null;
  title: string;
  sport?: Sport;
  status: SessionStatus;
  format: SessionFormat;
  gender_rule: GenderRule;
  schedule_mode: ScheduleMode;
  is_mexicano?: number;
  scoring_mode?: ScoringMode;
  scoring_config_json?: string;
  court_count: number;
  target_score: number;
  total_rounds: number | null;
  skill_balancing: number;
  avoid_repeats: number;
  fair_bench_rotation: number;
  per_court_queue: number;
  umpire_pin_hash?: string | null;
  umpire_pin_salt?: string | null;
  umpire_pin_version?: number;
  started_at: string;
  ended_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface SessionUmpireAuthRow {
  id: string;
  title: string;
  status: SessionStatus;
  sport: Sport;
  format: SessionFormat;
  scheduleMode: ScheduleMode;
  courtCount: number;
  targetScore: number;
  umpirePinHash: string | null;
  umpirePinSalt: string | null;
  umpirePinVersion: number;
  updatedAt: string;
}

interface SessionListRow extends SessionRow {
  player_count: number;
  round_count: number;
  has_expense: number;
  paid_count: number;
  paying_count: number;
}

interface SessionPlayerRow {
  id: string;
  session_id: string;
  player_id: string | null;
  display_name: string;
  gender: Gender | null;
  skill_level: number;
  status: SessionPlayerStatus;
  join_round: number;
  join_play_offset: number;
  created_at: string;
}

function mapSession(row: SessionRow): SessionDto {
  const sport: Sport = row.sport ?? 'badminton';
  const scoringMode: ScoringMode = row.scoring_mode ?? 'badminton_rally';
  const scheduleMode: ScheduleMode =
    row.schedule_mode === 'americano' && Number(row.is_mexicano ?? 0) === 1
      ? 'mexicano'
      : row.schedule_mode;
  return {
    id: row.id,
    clubId: row.club_id,
    title: row.title,
    sport,
    status: row.status,
    format: row.format,
    genderRule: row.gender_rule,
    scheduleMode,
    scoringMode,
    scoringConfig: parseScoringConfigJson(scoringMode, row.scoring_config_json),
    courtCount: Number(row.court_count),
    targetScore: Number(row.target_score),
    totalRounds: row.total_rounds !== null ? Number(row.total_rounds) : null,
    perCourtQueue: Number(row.per_court_queue) === 1,
    umpireEnabled: Boolean(row.umpire_pin_hash && row.umpire_pin_salt),
    rules: {
      skillBalancing: Number(row.skill_balancing) === 1,
      avoidRepeats: Number(row.avoid_repeats) === 1,
      fairBenchRotation: Number(row.fair_bench_rotation) === 1,
    },
    startedAt: row.started_at,
    endedAt: row.ended_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapSessionPlayer(row: SessionPlayerRow): SessionPlayerDto {
  return {
    id: row.id,
    sessionId: row.session_id,
    playerId: row.player_id,
    displayName: row.display_name,
    gender: row.gender,
    skillLevel: Number(row.skill_level),
    status: row.status,
    joinRound: Number(row.join_round),
    joinPlayOffset: Number(row.join_play_offset),
    createdAt: row.created_at,
  };
}

export interface ResolvedSessionPlayerSeed {
  id: string;
  playerId: string | null;
  displayName: string;
  gender: Gender | null;
  skillLevel: number;
}

export class SessionsRepository {
  constructor(private readonly db: DbAdapter) {}

  async listSessions(filters: {
    status?: SessionStatus;
    clubId?: string;
    sport?: Sport | 'all';
    limit: number;
    offset: number;
  }): Promise<{ sessions: SessionListItemDto[]; total: number; limit: number; offset: number }> {
    const whereClauses: string[] = [];
    const params: SqlParam[] = [];

    if (filters.status) {
      whereClauses.push('s.status = ?');
      params.push(filters.status);
    }
    if (filters.clubId) {
      whereClauses.push('s.club_id = ?');
      params.push(filters.clubId);
    }
    if (filters.sport && filters.sport !== 'all') {
      whereClauses.push('s.sport = ?');
      params.push(filters.sport);
    }

    const whereSql = whereClauses.length > 0 ? `WHERE ${whereClauses.join(' AND ')}` : '';

    const countRow = await this.db.queryOne<{ total: number }>(
      `SELECT COUNT(*) AS total FROM sessions s ${whereSql}`,
      params,
    );
    const total = countRow ? Number(countRow.total) : 0;

    const rows = await this.db.query<SessionListRow>(
      `SELECT
        s.*,
        (SELECT COUNT(*) FROM session_players sp WHERE sp.session_id = s.id) AS player_count,
        (SELECT COUNT(*) FROM rounds r WHERE r.session_id = s.id) AS round_count,
        (SELECT COUNT(*) FROM session_expenses se WHERE se.session_id = s.id) AS has_expense,
        (SELECT COUNT(*)
         FROM expense_participants ep
         JOIN session_expenses se ON se.id = ep.expense_id
         WHERE se.session_id = s.id AND ep.is_exempt = 0 AND ep.is_paid = 1) AS paid_count,
        (SELECT COUNT(*)
         FROM expense_participants ep
         JOIN session_expenses se ON se.id = ep.expense_id
         WHERE se.session_id = s.id AND ep.is_exempt = 0) AS paying_count
      FROM sessions s
      ${whereSql}
      ORDER BY s.started_at DESC, s.created_at DESC
      LIMIT ? OFFSET ?`,
      [...params, filters.limit, filters.offset],
    );

    const sessions: SessionListItemDto[] = rows.map((row) => ({
      ...mapSession(row),
      playerCount: Number(row.player_count),
      roundCount: Number(row.round_count),
      hasExpense: Number(row.has_expense) > 0,
      paidCount: Number(row.paid_count),
      payingCount: Number(row.paying_count),
    }));

    return {
      sessions,
      total,
      limit: filters.limit,
      offset: filters.offset,
    };
  }

  async getSessionById(sessionId: string): Promise<SessionDto | null> {
    const row = await this.db.queryOne<SessionRow>('SELECT * FROM sessions WHERE id = ?', [
      sessionId,
    ]);
    return row ? mapSession(row) : null;
  }

  async getSessionUmpireAuth(sessionId: string): Promise<SessionUmpireAuthRow | null> {
    const row = await this.db.queryOne<{
      id: string;
      title: string;
      status: SessionStatus;
      sport?: Sport;
      format: SessionFormat;
      schedule_mode: ScheduleMode;
      is_mexicano?: number;
      court_count: number;
      target_score: number;
      umpire_pin_hash: string | null;
      umpire_pin_salt: string | null;
      umpire_pin_version: number;
      updated_at: string;
    }>(
      `SELECT id, title, status, sport, format, schedule_mode, is_mexicano,
              court_count, target_score,
              umpire_pin_hash, umpire_pin_salt, umpire_pin_version, updated_at
       FROM sessions
       WHERE id = ?`,
      [sessionId],
    );
    if (!row) return null;

    const scheduleMode: ScheduleMode =
      row.schedule_mode === 'americano' && Number(row.is_mexicano ?? 0) === 1
        ? 'mexicano'
        : row.schedule_mode;

    return {
      id: row.id,
      title: row.title,
      status: row.status,
      sport: row.sport ?? 'badminton',
      format: row.format,
      scheduleMode,
      courtCount: Number(row.court_count),
      targetScore: Number(row.target_score),
      umpirePinHash: row.umpire_pin_hash ?? null,
      umpirePinSalt: row.umpire_pin_salt ?? null,
      umpirePinVersion: Number(row.umpire_pin_version ?? 0),
      updatedAt: row.updated_at,
    };
  }

  async setSessionUmpirePin(
    sessionId: string,
    pinHash: string,
    pinSalt: string,
    now: string,
  ): Promise<{ pinVersion: number }> {
    const res = await this.db.execute(
      `UPDATE sessions
       SET umpire_pin_hash = ?,
           umpire_pin_salt = ?,
           umpire_pin_version = umpire_pin_version + 1,
           updated_at = ?
       WHERE id = ?`,
      [pinHash, pinSalt, now, sessionId],
    );
    if (res.changes === 0) {
      throw new AppError(404, 'NOT_FOUND', 'Session not found.');
    }
    const row = await this.db.queryOne<{ umpire_pin_version: number }>(
      'SELECT umpire_pin_version FROM sessions WHERE id = ?',
      [sessionId],
    );
    return { pinVersion: Number(row?.umpire_pin_version ?? 0) };
  }

  async clearSessionUmpirePin(
    sessionId: string,
    now: string,
  ): Promise<{ pinVersion: number }> {
    const res = await this.db.execute(
      `UPDATE sessions
       SET umpire_pin_hash = NULL,
           umpire_pin_salt = NULL,
           umpire_pin_version = umpire_pin_version + 1,
           updated_at = ?
       WHERE id = ?`,
      [now, sessionId],
    );
    if (res.changes === 0) {
      throw new AppError(404, 'NOT_FOUND', 'Session not found.');
    }
    const row = await this.db.queryOne<{ umpire_pin_version: number }>(
      'SELECT umpire_pin_version FROM sessions WHERE id = ?',
      [sessionId],
    );
    return { pinVersion: Number(row?.umpire_pin_version ?? 0) };
  }

  async getLatestActiveSessionId(): Promise<string | null> {
    const row = await this.db.queryOne<{ id: string }>(
      `SELECT id FROM sessions
       WHERE status = 'active'
       ORDER BY started_at DESC, created_at DESC
       LIMIT 1`,
    );
    return row?.id ?? null;
  }

  async getSessionEtagFingerprint(sessionId: string): Promise<string | null> {
    const row = await this.db.queryOne<{
      updated_at: string;
      max_round_updated: string | null;
      round_count: number;
      max_match_updated: string | null;
      max_expense_updated: string | null;
      max_ep_updated: string | null;
      player_count: number;
    }>(
      `SELECT
        s.updated_at AS updated_at,
        (SELECT MAX(r.updated_at) FROM rounds r WHERE r.session_id = s.id) AS max_round_updated,
        (SELECT COUNT(*) FROM rounds r WHERE r.session_id = s.id) AS round_count,
        (SELECT MAX(m.updated_at)
         FROM matches m
         JOIN rounds r ON r.id = m.round_id
         WHERE r.session_id = s.id) AS max_match_updated,
        (SELECT se.updated_at FROM session_expenses se WHERE se.session_id = s.id) AS max_expense_updated,
        (SELECT MAX(ep.updated_at)
         FROM expense_participants ep
         JOIN session_expenses se ON se.id = ep.expense_id
         WHERE se.session_id = s.id) AS max_ep_updated,
        (SELECT COUNT(*) FROM session_players sp WHERE sp.session_id = s.id) AS player_count
      FROM sessions s
      WHERE s.id = ?`,
      [sessionId],
    );

    if (!row) return null;

    return [
      sessionId,
      row.updated_at,
      row.max_round_updated ?? '',
      String(row.round_count),
      row.max_match_updated ?? '',
      row.max_expense_updated ?? '',
      row.max_ep_updated ?? '',
      String(row.player_count),
    ].join('|');
  }

  async listSessionPlayers(sessionId: string): Promise<SessionPlayerDto[]> {
    const rows = await this.db.query<SessionPlayerRow>(
      `SELECT id, session_id, player_id, display_name, gender, skill_level,
              status, join_round, join_play_offset, created_at
       FROM session_players
       WHERE session_id = ?
       ORDER BY created_at ASC, display_name ASC`,
      [sessionId],
    );
    return rows.map(mapSessionPlayer);
  }

  async getSessionPlayerById(sessionId: string, spId: string): Promise<SessionPlayerDto | null> {
    const row = await this.db.queryOne<SessionPlayerRow>(
      `SELECT id, session_id, player_id, display_name, gender, skill_level,
              status, join_round, join_play_offset, created_at
       FROM session_players
       WHERE id = ? AND session_id = ?`,
      [spId, sessionId],
    );
    return row ? mapSessionPlayer(row) : null;
  }

  async createSession(params: {
    sessionId: string;
    input: CreateSessionInput;
    resolvedPlayers: ResolvedSessionPlayerSeed[];
    initialRounds: GeneratedRound[];
    now: string;
  }): Promise<void> {
    const { sessionId, input, resolvedPlayers, initialRounds, now } = params;

    const sport: Sport = input.sport ?? 'badminton';
    const sportConfig = getSportConfig(sport);
    const scoringMode: ScoringMode = input.scoringMode ?? sportConfig.defaultScoringMode;
    const scoringConfigJson = serializeScoringConfig(scoringMode, input.scoringConfig);
    const isMexicano = input.scheduleMode === 'mexicano' ? 1 : 0;
    const dbScheduleMode = input.scheduleMode === 'mexicano' ? 'americano' : input.scheduleMode;
    const isRotatingPointsMode =
      input.scheduleMode === 'americano' || input.scheduleMode === 'mexicano';
    const targetScore = input.targetScore ?? sportConfig.defaultTargetScore;

    const statements: SqlStatement[] = [
      {
        sql: `INSERT INTO sessions (
                id, club_id, title, sport, status, format, gender_rule, schedule_mode,
                is_mexicano, scoring_mode, scoring_config_json,
                court_count, target_score, total_rounds,
                skill_balancing, avoid_repeats, fair_bench_rotation, per_court_queue,
                started_at, ended_at, created_at, updated_at
              ) VALUES (?, ?, ?, ?, 'active', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)`,
        params: [
          sessionId,
          input.clubId ?? null,
          input.title,
          sport,
          input.format,
          input.genderRule ?? 'any',
          dbScheduleMode,
          isMexicano,
          scoringMode,
          scoringConfigJson,
          input.courtCount,
          targetScore,
          input.totalRounds ?? null,
          input.skillBalancing === false ? 0 : 1,
          isRotatingPointsMode || input.avoidRepeats !== false ? 1 : 0,
          isRotatingPointsMode || input.fairBenchRotation !== false ? 1 : 0,
          input.perCourtQueue ? 1 : 0,
          now,
          now,
          now,
        ],
      },
    ];

    for (const p of resolvedPlayers) {
      statements.push({
        sql: `INSERT INTO session_players (
                id, session_id, player_id, display_name, gender, skill_level,
                status, join_round, join_play_offset, created_at
              ) VALUES (?, ?, ?, ?, ?, ?, 'active', 1, 0, ?)`,
        params: [p.id, sessionId, p.playerId, p.displayName, p.gender, p.skillLevel, now],
      });
    }

    for (const gr of initialRounds) {
      const built = buildInsertRoundStatements(sessionId, gr, now);
      statements.push(...built.statements);
    }

    await this.db.batch(statements);
  }

  async updateSession(
    sessionId: string,
    input: UpdateSessionInput,
    now: string,
  ): Promise<SessionDto> {
    const existing = await this.getSessionById(sessionId);
    if (!existing) {
      throw new AppError(404, 'NOT_FOUND', 'Session not found.');
    }

    const nextTitle = input.title ?? existing.title;
    const nextStatus = input.status ?? existing.status;
    const nextGenderRule = input.genderRule ?? existing.genderRule;
    const nextCourtCount = input.courtCount ?? existing.courtCount;
    if (existing.perCourtQueue && nextCourtCount < 2) {
      throw new AppError(
        400,
        'VALIDATION_ERROR',
        'courtCount must be at least 2 when perCourtQueue is enabled.',
        { field: 'courtCount' },
      );
    }
    const nextTargetScore = input.targetScore ?? existing.targetScore;
    const nextTotalRounds =
      input.totalRounds !== undefined ? input.totalRounds : existing.totalRounds;
    const nextSkillBalancing = input.skillBalancing ?? existing.rules.skillBalancing;
    const isRotatingPointsMode =
      existing.scheduleMode === 'americano' || existing.scheduleMode === 'mexicano';
    const nextAvoidRepeats = isRotatingPointsMode
      ? true
      : (input.avoidRepeats ?? existing.rules.avoidRepeats);
    const nextFairBench = isRotatingPointsMode
      ? true
      : (input.fairBenchRotation ?? existing.rules.fairBenchRotation);

    let nextEndedAt = existing.endedAt;
    const isCompleting = input.status === 'completed' && existing.status !== 'completed';
    if (isCompleting) {
      nextEndedAt = now;
    } else if (input.status === 'active') {
      nextEndedAt = null;
    }

    if (isCompleting) {
      await this.db.execute(
        `UPDATE sessions
         SET title = ?, status = ?, gender_rule = ?, court_count = ?,
             target_score = ?, total_rounds = ?,
             skill_balancing = ?, avoid_repeats = ?, fair_bench_rotation = ?,
             ended_at = ?,
             umpire_pin_hash = NULL,
             umpire_pin_salt = NULL,
             umpire_pin_version = umpire_pin_version + 1,
             updated_at = ?
         WHERE id = ?`,
        [
          nextTitle,
          nextStatus,
          nextGenderRule,
          nextCourtCount,
          nextTargetScore,
          nextTotalRounds,
          nextSkillBalancing ? 1 : 0,
          nextAvoidRepeats ? 1 : 0,
          nextFairBench ? 1 : 0,
          nextEndedAt,
          now,
          sessionId,
        ],
      );
    } else {
      await this.db.execute(
        `UPDATE sessions
         SET title = ?, status = ?, gender_rule = ?, court_count = ?,
             target_score = ?, total_rounds = ?,
             skill_balancing = ?, avoid_repeats = ?, fair_bench_rotation = ?,
             ended_at = ?, updated_at = ?
         WHERE id = ?`,
        [
          nextTitle,
          nextStatus,
          nextGenderRule,
          nextCourtCount,
          nextTargetScore,
          nextTotalRounds,
          nextSkillBalancing ? 1 : 0,
          nextAvoidRepeats ? 1 : 0,
          nextFairBench ? 1 : 0,
          nextEndedAt,
          now,
          sessionId,
        ],
      );
    }

    const updated = await this.getSessionById(sessionId);
    if (!updated) {
      throw new AppError(404, 'NOT_FOUND', 'Session not found.');
    }
    return updated;
  }

  async deleteSession(sessionId: string): Promise<boolean> {
    const res = await this.db.execute('DELETE FROM sessions WHERE id = ?', [sessionId]);
    return res.changes > 0;
  }

  async addLateJoiner(params: {
    sessionId: string;
    playerId: string | null;
    displayName: string;
    gender: Gender | null;
    skillLevel: number;
    now: string;
  }): Promise<SessionPlayerDto> {
    const { sessionId, playerId, displayName, gender, skillLevel, now } = params;

    // Exclude unstarted 'pending' rounds (e.g. pre-generated future rounds in full_schedule mode)
    const maxRoundRow = await this.db.queryOne<{ max_round: number | null }>(
      'SELECT MAX(round_number) AS max_round FROM rounds WHERE session_id = ? AND status != ?',
      [sessionId, 'pending'],
    );
    const maxRound = maxRoundRow?.max_round !== null && maxRoundRow?.max_round !== undefined
      ? Number(maxRoundRow.max_round)
      : 0;
    const joinRound = maxRound + 1;

    // Spec 8.2: join_play_offset = min(actualGamesPlayed of currently active players),
    // excluding unstarted 'pending' rounds so pre-generated full_schedule rounds are not counted.
    const activePlayCounts = await this.db.query<{ sp_id: string; games_played: number }>(
      `SELECT
        sp.id AS sp_id,
        (
          SELECT COUNT(*)
          FROM matches m
          JOIN rounds r ON r.id = m.round_id
          WHERE r.session_id = sp.session_id
            AND r.status != ?
            AND (
              m.team_a_p1_id = sp.id OR
              m.team_a_p2_id = sp.id OR
              m.team_b_p1_id = sp.id OR
              m.team_b_p2_id = sp.id
            )
        ) AS games_played
      FROM session_players sp
      WHERE sp.session_id = ? AND sp.status = 'active'`,
      ['pending', sessionId],
    );

    let joinPlayOffset = 0;
    if (activePlayCounts.length > 0) {
      joinPlayOffset = Math.min(...activePlayCounts.map((r) => Number(r.games_played)));
    }

    const spId = crypto.randomUUID();
    const statements: SqlStatement[] = [
      {
        sql: `INSERT INTO session_players (
                id, session_id, player_id, display_name, gender, skill_level,
                status, join_round, join_play_offset, created_at
              ) VALUES (?, ?, ?, ?, ?, ?, 'active', ?, ?, ?)`,
        params: [
          spId,
          sessionId,
          playerId,
          displayName,
          gender,
          skillLevel,
          joinRound,
          joinPlayOffset,
          now,
        ],
      },
      {
        sql: 'UPDATE sessions SET updated_at = ? WHERE id = ?',
        params: [now, sessionId],
      },
    ];

    const expenseRow = await this.db.queryOne<{ id: string }>(
      'SELECT id FROM session_expenses WHERE session_id = ?',
      [sessionId],
    );
    if (expenseRow) {
      statements.push({
        sql: `INSERT OR IGNORE INTO expense_participants (
                expense_id, session_player_id, is_exempt, is_paid, updated_at
              ) VALUES (?, ?, 0, 0, ?)`,
        params: [expenseRow.id, spId, now],
      });
    }

    await this.db.batch(statements);

    return {
      id: spId,
      sessionId,
      playerId,
      displayName,
      gender,
      skillLevel,
      status: 'active',
      joinRound,
      joinPlayOffset,
      createdAt: now,
    };
  }

  async updateSessionPlayer(
    sessionId: string,
    spId: string,
    input: UpdateSessionPlayerInput,
    now: string,
  ): Promise<SessionPlayerDto> {
    const existing = await this.getSessionPlayerById(sessionId, spId);
    if (!existing) {
      throw new AppError(404, 'NOT_FOUND', 'Session player not found.');
    }

    const nextStatus = input.status ?? existing.status;
    const nextDisplayName = input.displayName ?? existing.displayName;
    const nextGender = input.gender !== undefined ? input.gender : existing.gender;
    const nextSkill = input.skillLevel ?? existing.skillLevel;

    await this.db.batch([
      {
        sql: `UPDATE session_players
              SET status = ?, display_name = ?, gender = ?, skill_level = ?
              WHERE id = ? AND session_id = ?`,
        params: [nextStatus, nextDisplayName, nextGender, nextSkill, spId, sessionId],
      },
      {
        sql: 'UPDATE sessions SET updated_at = ? WHERE id = ?',
        params: [now, sessionId],
      },
    ]);

    return {
      ...existing,
      status: nextStatus,
      displayName: nextDisplayName,
      gender: nextGender,
      skillLevel: nextSkill,
    };
  }
}

export type { AddSessionPlayerInput };
