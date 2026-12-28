import {
  AppError,
  type ClubDto,
  type CreateClubInput,
  type CreatePlayerInput,
  type Gender,
  type PlayerDto,
  type Sport,
  type UpdateClubInput,
  type UpdatePlayerInput,
} from '../../shared/types.js';
import { buildPlaceholders, type DbAdapter, type SqlStatement } from '../db/adapter.js';

interface ClubRow {
  id: string;
  name: string;
  default_currency: string;
  default_sport?: Sport;
  active_player_count?: number;
  created_at: string;
  updated_at: string;
}

interface PlayerRow {
  id: string;
  club_id: string;
  name: string;
  gender: Gender | null;
  skill_level: number;
  is_archived: number;
  created_at: string;
  updated_at: string;
}

function mapClub(row: ClubRow): ClubDto {
  return {
    id: row.id,
    name: row.name,
    defaultCurrency: row.default_currency,
    defaultSport: row.default_sport ?? 'badminton',
    ...(row.active_player_count !== undefined
      ? { activePlayerCount: Number(row.active_player_count) }
      : {}),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapPlayer(row: PlayerRow): PlayerDto {
  return {
    id: row.id,
    clubId: row.club_id,
    name: row.name,
    gender: row.gender,
    skillLevel: Number(row.skill_level),
    isArchived: Number(row.is_archived) === 1,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export class ClubsRepository {
  constructor(private readonly db: DbAdapter) {}

  async listClubs(): Promise<ClubDto[]> {
    const rows = await this.db.query<ClubRow>(
      `SELECT
        c.id,
        c.name,
        c.default_currency,
        c.default_sport,
        c.created_at,
        c.updated_at,
        COUNT(p.id) AS active_player_count
      FROM clubs c
      LEFT JOIN players p ON p.club_id = c.id AND p.is_archived = 0
      GROUP BY c.id
      ORDER BY c.created_at ASC, c.name ASC`,
    );
    return rows.map(mapClub);
  }

  async getClubById(clubId: string): Promise<ClubDto | null> {
    const row = await this.db.queryOne<ClubRow>(
      `SELECT
        c.id,
        c.name,
        c.default_currency,
        c.default_sport,
        c.created_at,
        c.updated_at,
        COUNT(p.id) AS active_player_count
      FROM clubs c
      LEFT JOIN players p ON p.club_id = c.id AND p.is_archived = 0
      WHERE c.id = ?
      GROUP BY c.id`,
      [clubId],
    );
    return row ? mapClub(row) : null;
  }

  async createClub(input: CreateClubInput, now: string): Promise<ClubDto> {
    const id = crypto.randomUUID();
    const currency = input.defaultCurrency ?? 'IDR';
    const defaultSport: Sport = input.defaultSport ?? 'badminton';
    await this.db.execute(
      `INSERT INTO clubs (id, name, default_currency, default_sport, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [id, input.name, currency, defaultSport, now, now],
    );
    return {
      id,
      name: input.name,
      defaultCurrency: currency,
      defaultSport,
      activePlayerCount: 0,
      createdAt: now,
      updatedAt: now,
    };
  }

  async updateClub(clubId: string, input: UpdateClubInput, now: string): Promise<ClubDto> {
    const existing = await this.getClubById(clubId);
    if (!existing) {
      throw new AppError(404, 'NOT_FOUND', 'Club not found.');
    }

    const nextName = input.name ?? existing.name;
    const nextCurrency = input.defaultCurrency ?? existing.defaultCurrency;
    const nextSport = input.defaultSport ?? existing.defaultSport;

    await this.db.execute(
      `UPDATE clubs SET name = ?, default_currency = ?, default_sport = ?, updated_at = ? WHERE id = ?`,
      [nextName, nextCurrency, nextSport, now, clubId],
    );

    return {
      ...existing,
      name: nextName,
      defaultCurrency: nextCurrency,
      defaultSport: nextSport,
      updatedAt: now,
    };
  }

  async deleteClub(clubId: string): Promise<boolean> {
    const res = await this.db.execute('DELETE FROM clubs WHERE id = ?', [clubId]);
    return res.changes > 0;
  }

  async listClubPlayers(clubId: string, includeArchived: boolean): Promise<PlayerDto[]> {
    const club = await this.db.queryOne<{ id: string }>('SELECT id FROM clubs WHERE id = ?', [
      clubId,
    ]);
    if (!club) {
      throw new AppError(404, 'NOT_FOUND', 'Club not found.');
    }

    const sql = includeArchived
      ? `SELECT id, club_id, name, gender, skill_level, is_archived, created_at, updated_at
         FROM players
         WHERE club_id = ?
         ORDER BY is_archived ASC, name ASC, created_at ASC`
      : `SELECT id, club_id, name, gender, skill_level, is_archived, created_at, updated_at
         FROM players
         WHERE club_id = ? AND is_archived = 0
         ORDER BY name ASC, created_at ASC`;

    const rows = await this.db.query<PlayerRow>(sql, [clubId]);
    return rows.map(mapPlayer);
  }

  async getPlayerById(playerId: string): Promise<PlayerDto | null> {
    const row = await this.db.queryOne<PlayerRow>(
      `SELECT id, club_id, name, gender, skill_level, is_archived, created_at, updated_at
       FROM players WHERE id = ?`,
      [playerId],
    );
    return row ? mapPlayer(row) : null;
  }

  async getPlayersByIds(playerIds: string[]): Promise<Map<string, PlayerDto>> {
    const result = new Map<string, PlayerDto>();
    const unique = [...new Set(playerIds)];
    if (unique.length === 0) return result;

    const placeholders = buildPlaceholders(unique.length);
    const rows = await this.db.query<PlayerRow>(
      `SELECT id, club_id, name, gender, skill_level, is_archived, created_at, updated_at
       FROM players WHERE id IN (${placeholders})`,
      unique,
    );
    for (const row of rows) {
      result.set(row.id, mapPlayer(row));
    }
    return result;
  }

  async createPlayers(
    clubId: string,
    inputs: CreatePlayerInput[],
    now: string,
  ): Promise<PlayerDto[]> {
    const club = await this.db.queryOne<{ id: string }>('SELECT id FROM clubs WHERE id = ?', [
      clubId,
    ]);
    if (!club) {
      throw new AppError(404, 'NOT_FOUND', 'Club not found.');
    }

    const statements: SqlStatement[] = [];
    const created: PlayerDto[] = [];

    for (const input of inputs) {
      const id = crypto.randomUUID();
      const gender = input.gender ?? null;
      const skillLevel = input.skillLevel ?? 3;
      statements.push({
        sql: `INSERT INTO players (id, club_id, name, gender, skill_level, is_archived, created_at, updated_at)
              VALUES (?, ?, ?, ?, ?, 0, ?, ?)`,
        params: [id, clubId, input.name, gender, skillLevel, now, now],
      });
      created.push({
        id,
        clubId,
        name: input.name,
        gender,
        skillLevel,
        isArchived: false,
        createdAt: now,
        updatedAt: now,
      });
    }

    await this.db.batch(statements);
    return created;
  }

  async updatePlayer(
    playerId: string,
    input: UpdatePlayerInput,
    now: string,
  ): Promise<PlayerDto> {
    const existing = await this.getPlayerById(playerId);
    if (!existing) {
      throw new AppError(404, 'NOT_FOUND', 'Player not found.');
    }

    const nextName = input.name ?? existing.name;
    const nextGender = input.gender !== undefined ? input.gender : existing.gender;
    const nextSkill = input.skillLevel ?? existing.skillLevel;
    const nextArchived = input.isArchived !== undefined ? input.isArchived : existing.isArchived;

    await this.db.execute(
      `UPDATE players
       SET name = ?, gender = ?, skill_level = ?, is_archived = ?, updated_at = ?
       WHERE id = ?`,
      [nextName, nextGender, nextSkill, nextArchived ? 1 : 0, now, playerId],
    );

    return {
      ...existing,
      name: nextName,
      gender: nextGender,
      skillLevel: nextSkill,
      isArchived: nextArchived,
      updatedAt: now,
    };
  }

  async deleteOrArchivePlayer(playerId: string, now: string): Promise<boolean> {
    const existing = await this.db.queryOne<{ id: string }>(
      'SELECT id FROM players WHERE id = ?',
      [playerId],
    );
    if (!existing) return false;

    const usage = await this.db.queryOne<{ cnt: number }>(
      'SELECT COUNT(*) AS cnt FROM session_players WHERE player_id = ?',
      [playerId],
    );

    if (usage && Number(usage.cnt) > 0) {
      await this.db.execute(
        'UPDATE players SET is_archived = 1, updated_at = ? WHERE id = ?',
        [now, playerId],
      );
    } else {
      await this.db.execute('DELETE FROM players WHERE id = ?', [playerId]);
    }
    return true;
  }
}
