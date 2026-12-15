import {
  AppError,
  type GeneratedMatch,
  type GeneratedRound,
  type MatchDto,
  type MatchStatus,
  type RoundDto,
  type RoundStatus,
  type RoundWarning,
} from '../../shared/types.js';
import { buildPlaceholders, type DbAdapter, type SqlStatement } from '../db/adapter.js';

interface RoundRow {
  id: string;
  session_id: string;
  round_number: number;
  status: RoundStatus;
  reshuffle_nonce: number;
  warnings_json: string;
  created_at: string;
  updated_at: string;
}

interface MatchRow {
  id: string;
  round_id: string;
  court_number: number;
  team_a_p1_id: string;
  team_a_p2_id: string | null;
  team_b_p1_id: string;
  team_b_p2_id: string | null;
  team_a_score: number | null;
  team_b_score: number | null;
  status: MatchStatus;
  updated_at: string;
}

interface BenchRow {
  round_id: string;
  session_player_id: string;
}

function parseWarnings(json: string): RoundWarning[] {
  try {
    const parsed = JSON.parse(json);
    return Array.isArray(parsed) ? (parsed as RoundWarning[]) : [];
  } catch {
    return [];
  }
}

function mapMatch(row: MatchRow): MatchDto {
  const teamA = row.team_a_p2_id ? [row.team_a_p1_id, row.team_a_p2_id] : [row.team_a_p1_id];
  const teamB = row.team_b_p2_id ? [row.team_b_p1_id, row.team_b_p2_id] : [row.team_b_p1_id];
  return {
    id: row.id,
    roundId: row.round_id,
    courtNumber: Number(row.court_number),
    teamA,
    teamB,
    teamAScore: row.team_a_score !== null ? Number(row.team_a_score) : null,
    teamBScore: row.team_b_score !== null ? Number(row.team_b_score) : null,
    status: row.status,
    updatedAt: row.updated_at,
  };
}

export function buildInsertRoundStatements(
  sessionId: string,
  generated: GeneratedRound,
  now: string,
): { roundId: string; statements: SqlStatement[] } {
  const roundId = crypto.randomUUID();
  const statements: SqlStatement[] = [
    {
      sql: `INSERT INTO rounds (id, session_id, round_number, status, reshuffle_nonce, warnings_json, created_at, updated_at)
            VALUES (?, ?, ?, 'pending', ?, ?, ?, ?)`,
      params: [
        roundId,
        sessionId,
        generated.roundNumber,
        generated.reshuffleNonce,
        JSON.stringify(generated.warnings),
        now,
        now,
      ],
    },
  ];

  for (const m of generated.matches) {
    const matchId = crypto.randomUUID();
    statements.push({
      sql: `INSERT INTO matches (
              id, round_id, court_number,
              team_a_p1_id, team_a_p2_id, team_b_p1_id, team_b_p2_id,
              team_a_score, team_b_score, status, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, NULL, NULL, 'pending', ?)`,
      params: [
        matchId,
        roundId,
        m.courtNumber,
        m.teamA[0],
        m.teamA[1] ?? null,
        m.teamB[0],
        m.teamB[1] ?? null,
        now,
      ],
    });
  }

  for (const spId of generated.bench) {
    statements.push({
      sql: `INSERT INTO round_benches (round_id, session_player_id) VALUES (?, ?)`,
      params: [roundId, spId],
    });
  }

  return { roundId, statements };
}

const ROUND_ID_CHUNK_SIZE = 50;

function chunkArray<T>(items: readonly T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    chunks.push(items.slice(i, i + size));
  }
  return chunks;
}

export class RoundsRepository {
  constructor(private readonly db: DbAdapter) {}

  async listRoundsForSession(sessionId: string): Promise<RoundDto[]> {
    const roundRows = await this.db.query<RoundRow>(
      `SELECT id, session_id, round_number, status, reshuffle_nonce, warnings_json, created_at, updated_at
       FROM rounds
       WHERE session_id = ?
       ORDER BY round_number ASC`,
      [sessionId],
    );

    if (roundRows.length === 0) return [];

    const roundIdChunks = chunkArray(
      roundRows.map((r) => r.id),
      ROUND_ID_CHUNK_SIZE,
    );

    const matchRows: MatchRow[] = [];
    const benchRows: BenchRow[] = [];

    for (const chunk of roundIdChunks) {
      const placeholders = buildPlaceholders(chunk.length);
      const [chunkMatches, chunkBenches] = await Promise.all([
        this.db.query<MatchRow>(
          `SELECT id, round_id, court_number, team_a_p1_id, team_a_p2_id, team_b_p1_id, team_b_p2_id,
                  team_a_score, team_b_score, status, updated_at
           FROM matches
           WHERE round_id IN (${placeholders})
           ORDER BY court_number ASC`,
          chunk,
        ),
        this.db.query<BenchRow>(
          `SELECT round_id, session_player_id
           FROM round_benches
           WHERE round_id IN (${placeholders})
           ORDER BY session_player_id ASC`,
          chunk,
        ),
      ]);
      matchRows.push(...chunkMatches);
      benchRows.push(...chunkBenches);
    }

    const matchesByRound = new Map<string, MatchDto[]>();
    for (const m of matchRows) {
      const list = matchesByRound.get(m.round_id) ?? [];
      list.push(mapMatch(m));
      matchesByRound.set(m.round_id, list);
    }

    const benchesByRound = new Map<string, string[]>();
    for (const b of benchRows) {
      const list = benchesByRound.get(b.round_id) ?? [];
      list.push(b.session_player_id);
      benchesByRound.set(b.round_id, list);
    }

    return roundRows.map((r) => ({
      id: r.id,
      sessionId: r.session_id,
      roundNumber: Number(r.round_number),
      status: r.status,
      reshuffleNonce: Number(r.reshuffle_nonce),
      warnings: parseWarnings(r.warnings_json),
      matches: matchesByRound.get(r.id) ?? [],
      bench: benchesByRound.get(r.id) ?? [],
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    }));
  }

  async getRoundById(sessionId: string, roundId: string): Promise<RoundDto | null> {
    const row = await this.db.queryOne<RoundRow>(
      `SELECT id, session_id, round_number, status, reshuffle_nonce, warnings_json, created_at, updated_at
       FROM rounds
       WHERE id = ? AND session_id = ?`,
      [roundId, sessionId],
    );
    if (!row) return null;

    const [matchRows, benchRows] = await Promise.all([
      this.db.query<MatchRow>(
        `SELECT id, round_id, court_number, team_a_p1_id, team_a_p2_id, team_b_p1_id, team_b_p2_id,
                team_a_score, team_b_score, status, updated_at
         FROM matches
         WHERE round_id = ?
         ORDER BY court_number ASC`,
        [roundId],
      ),
      this.db.query<BenchRow>(
        `SELECT round_id, session_player_id
         FROM round_benches
         WHERE round_id = ?
         ORDER BY session_player_id ASC`,
        [roundId],
      ),
    ]);

    return {
      id: row.id,
      sessionId: row.session_id,
      roundNumber: Number(row.round_number),
      status: row.status,
      reshuffleNonce: Number(row.reshuffle_nonce),
      warnings: parseWarnings(row.warnings_json),
      matches: matchRows.map(mapMatch),
      bench: benchRows.map((b) => b.session_player_id),
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }

  async persistGeneratedRounds(
    sessionId: string,
    generatedRounds: GeneratedRound[],
    deleteRoundIds: string[],
    now: string,
  ): Promise<RoundDto[]> {
    const statements: SqlStatement[] = [];

    if (deleteRoundIds.length > 0) {
      for (const chunk of chunkArray(deleteRoundIds, ROUND_ID_CHUNK_SIZE)) {
        const placeholders = buildPlaceholders(chunk.length);
        statements.push({
          sql: `DELETE FROM rounds WHERE id IN (${placeholders}) AND session_id = ?`,
          params: [...chunk, sessionId],
        });
      }
    }

    const createdIds: string[] = [];
    for (const gr of generatedRounds) {
      const built = buildInsertRoundStatements(sessionId, gr, now);
      createdIds.push(built.roundId);
      statements.push(...built.statements);
    }

    statements.push({
      sql: 'UPDATE sessions SET updated_at = ? WHERE id = ?',
      params: [now, sessionId],
    });

    await this.db.batch(statements);

    const allRounds = await this.listRoundsForSession(sessionId);
    const createdSet = new Set(createdIds);
    return allRounds.filter((r) => createdSet.has(r.id));
  }

  async replaceRoundAssignments(
    sessionId: string,
    roundId: string,
    nextNonce: number,
    generated: GeneratedRound,
    now: string,
  ): Promise<RoundDto> {
    const statements: SqlStatement[] = [
      {
        sql: 'DELETE FROM matches WHERE round_id = ?',
        params: [roundId],
      },
      {
        sql: 'DELETE FROM round_benches WHERE round_id = ?',
        params: [roundId],
      },
      {
        sql: `UPDATE rounds
              SET reshuffle_nonce = ?, warnings_json = ?, updated_at = ?
              WHERE id = ? AND session_id = ?`,
        params: [nextNonce, JSON.stringify(generated.warnings), now, roundId, sessionId],
      },
    ];

    for (const m of generated.matches) {
      const matchId = crypto.randomUUID();
      statements.push({
        sql: `INSERT INTO matches (
                id, round_id, court_number,
                team_a_p1_id, team_a_p2_id, team_b_p1_id, team_b_p2_id,
                team_a_score, team_b_score, status, updated_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, NULL, NULL, 'pending', ?)`,
        params: [
          matchId,
          roundId,
          m.courtNumber,
          m.teamA[0],
          m.teamA[1] ?? null,
          m.teamB[0],
          m.teamB[1] ?? null,
          now,
        ],
      });
    }

    for (const spId of generated.bench) {
      statements.push({
        sql: 'INSERT INTO round_benches (round_id, session_player_id) VALUES (?, ?)',
        params: [roundId, spId],
      });
    }

    statements.push({
      sql: 'UPDATE sessions SET updated_at = ? WHERE id = ?',
      params: [now, sessionId],
    });

    await this.db.batch(statements);

    const updated = await this.getRoundById(sessionId, roundId);
    if (!updated) {
      throw new AppError(404, 'NOT_FOUND', 'Round not found.');
    }
    return updated;
  }

  async applySwapToRound(
    sessionId: string,
    roundId: string,
    existingMatches: MatchDto[],
    swappedMatches: GeneratedMatch[],
    swappedBench: string[],
    warnings: RoundWarning[],
    now: string,
  ): Promise<RoundDto> {
    const matchIdByCourt = new Map<number, string>();
    for (const em of existingMatches) {
      matchIdByCourt.set(em.courtNumber, em.id);
    }

    const statements: SqlStatement[] = [];

    for (const sm of swappedMatches) {
      const matchId = matchIdByCourt.get(sm.courtNumber);
      if (!matchId) {
        throw new AppError(500, 'INTERNAL_ERROR', 'Missing match ID for court during swap.');
      }
      statements.push({
        sql: `UPDATE matches
              SET team_a_p1_id = ?, team_a_p2_id = ?, team_b_p1_id = ?, team_b_p2_id = ?, updated_at = ?
              WHERE id = ? AND round_id = ?`,
        params: [
          sm.teamA[0],
          sm.teamA[1] ?? null,
          sm.teamB[0],
          sm.teamB[1] ?? null,
          now,
          matchId,
          roundId,
        ],
      });
    }

    statements.push({
      sql: 'DELETE FROM round_benches WHERE round_id = ?',
      params: [roundId],
    });

    for (const spId of swappedBench) {
      statements.push({
        sql: 'INSERT INTO round_benches (round_id, session_player_id) VALUES (?, ?)',
        params: [roundId, spId],
      });
    }

    statements.push({
      sql: `UPDATE rounds SET warnings_json = ?, updated_at = ? WHERE id = ? AND session_id = ?`,
      params: [JSON.stringify(warnings), now, roundId, sessionId],
    });

    statements.push({
      sql: 'UPDATE sessions SET updated_at = ? WHERE id = ?',
      params: [now, sessionId],
    });

    await this.db.batch(statements);

    const updated = await this.getRoundById(sessionId, roundId);
    if (!updated) {
      throw new AppError(404, 'NOT_FOUND', 'Round not found.');
    }
    return updated;
  }

  async markRoundInProgress(
    sessionId: string,
    roundId: string,
    now: string,
  ): Promise<RoundDto> {
    await this.db.batch([
      {
        sql: `UPDATE rounds SET status = 'in_progress', updated_at = ? WHERE id = ? AND session_id = ?`,
        params: [now, roundId, sessionId],
      },
      {
        sql: 'UPDATE sessions SET updated_at = ? WHERE id = ?',
        params: [now, sessionId],
      },
    ]);

    const updated = await this.getRoundById(sessionId, roundId);
    if (!updated) {
      throw new AppError(404, 'NOT_FOUND', 'Round not found.');
    }
    return updated;
  }

  async getMatchWithContext(matchId: string): Promise<{
    match: MatchDto;
    roundId: string;
    roundStatus: RoundStatus;
    sessionId: string;
    scheduleMode: 'round_by_round' | 'full_schedule' | 'americano';
    targetScore: number;
    siblingMatches: MatchDto[];
  } | null> {
    const row = await this.db.queryOne<
      MatchRow & {
        round_status: RoundStatus;
        session_id: string;
        schedule_mode: 'round_by_round' | 'full_schedule' | 'americano';
        target_score: number;
      }
    >(
      `SELECT
        m.id, m.round_id, m.court_number,
        m.team_a_p1_id, m.team_a_p2_id, m.team_b_p1_id, m.team_b_p2_id,
        m.team_a_score, m.team_b_score, m.status, m.updated_at,
        r.status AS round_status,
        r.session_id AS session_id,
        s.schedule_mode AS schedule_mode,
        s.target_score AS target_score
      FROM matches m
      JOIN rounds r ON r.id = m.round_id
      JOIN sessions s ON s.id = r.session_id
      WHERE m.id = ?`,
      [matchId],
    );

    if (!row) return null;

    const siblings = await this.db.query<MatchRow>(
      `SELECT id, round_id, court_number, team_a_p1_id, team_a_p2_id, team_b_p1_id, team_b_p2_id,
              team_a_score, team_b_score, status, updated_at
       FROM matches
       WHERE round_id = ?
       ORDER BY court_number ASC`,
      [row.round_id],
    );

    return {
      match: mapMatch(row),
      roundId: row.round_id,
      roundStatus: row.round_status,
      sessionId: row.session_id,
      scheduleMode: row.schedule_mode,
      targetScore: Number(row.target_score),
      siblingMatches: siblings.map(mapMatch),
    };
  }

  async saveMatchScore(params: {
    matchId: string;
    roundId: string;
    sessionId: string;
    teamAScore: number;
    teamBScore: number;
    newRoundStatus: RoundStatus;
    now: string;
  }): Promise<MatchDto> {
    await this.db.batch([
      {
        sql: `UPDATE matches
              SET team_a_score = ?, team_b_score = ?, status = 'completed', updated_at = ?
              WHERE id = ?`,
        params: [params.teamAScore, params.teamBScore, params.now, params.matchId],
      },
      {
        sql: `UPDATE rounds SET status = ?, updated_at = ? WHERE id = ?`,
        params: [params.newRoundStatus, params.now, params.roundId],
      },
      {
        sql: `UPDATE sessions SET updated_at = ? WHERE id = ?`,
        params: [params.now, params.sessionId],
      },
    ]);

    const row = await this.db.queryOne<MatchRow>(
      `SELECT id, round_id, court_number, team_a_p1_id, team_a_p2_id, team_b_p1_id, team_b_p2_id,
              team_a_score, team_b_score, status, updated_at
       FROM matches WHERE id = ?`,
      [params.matchId],
    );
    if (!row) {
      throw new AppError(404, 'NOT_FOUND', 'Match not found.');
    }
    return mapMatch(row);
  }
}
