import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it } from 'vitest';
import type { DbAdapter } from '../src/server/db/adapter.js';
import {
  D1Adapter,
  type D1DatabaseLike,
  type D1PreparedStatementLike,
} from '../src/server/db/d1-adapter.js';
import { resolveMigrationsDir, runMigrations } from '../src/server/db/migrate.js';
import { BetterSqliteAdapter } from '../src/server/db/sqlite-adapter.js';

/**
 * In-memory Cloudflare D1 simulator backed by better-sqlite3 to verify strict
 * SQL and atomic batch() parity between D1Adapter and BetterSqliteAdapter.
 */
function createSimulatedD1(): { d1: D1DatabaseLike; raw: Database.Database } {
  const raw = new Database(':memory:');
  raw.pragma('foreign_keys = ON');
  const migrationsDir = resolveMigrationsDir();
  const migrationFiles = fs
    .readdirSync(migrationsDir)
    .filter((f) => f.endsWith('.sql'))
    .sort((a, b) => a.localeCompare(b));
  for (const file of migrationFiles) {
    const schemaSql = fs.readFileSync(path.join(migrationsDir, file), 'utf8');
    raw.exec(schemaSql);
  }

  interface BoundStmt extends D1PreparedStatementLike {
    _sql: string;
    _params: unknown[];
  }

  const makeStmt = (sql: string, params: unknown[] = []): BoundStmt => ({
    _sql: sql,
    _params: params,
    bind(...values: unknown[]) {
      return makeStmt(sql, values);
    },
    async all<T = Record<string, unknown>>() {
      const rows = raw.prepare(sql).all(...params) as T[];
      return { results: rows, success: true };
    },
    async first<T = Record<string, unknown>>() {
      const row = raw.prepare(sql).get(...params) as T | undefined;
      return row ?? null;
    },
    async run() {
      const info = raw.prepare(sql).run(...params);
      return { success: true, meta: { changes: Number(info.changes) } };
    },
  });

  const d1: D1DatabaseLike = {
    prepare(query: string) {
      return makeStmt(query);
    },
    async batch(statements: D1PreparedStatementLike[]) {
      const results: Array<{ success: boolean; meta?: { changes?: number } }> = [];
      const tx = raw.transaction(() => {
        for (const s of statements as BoundStmt[]) {
          const info = raw.prepare(s._sql).run(...s._params);
          results.push({ success: true, meta: { changes: Number(info.changes) } });
        }
      });
      tx();
      return results;
    },
  };

  return { d1, raw };
}

async function runAdapterParitySuite(db: DbAdapter) {
  const now = '2026-12-14T10:00:00.000Z';

  // Insert club + players atomically via batch()
  await db.batch([
    {
      sql: 'INSERT INTO clubs (id, name, default_currency, created_at, updated_at) VALUES (?, ?, ?, ?, ?)',
      params: ['c-1', 'GOR Senayan', 'IDR', now, now],
    },
    {
      sql: 'INSERT INTO players (id, club_id, name, gender, skill_level, is_archived, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 0, ?, ?)',
      params: ['p-1', 'c-1', 'Budi', 'M', 4, now, now],
    },
    {
      sql: 'INSERT INTO players (id, club_id, name, gender, skill_level, is_archived, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 0, ?, ?)',
      params: ['p-2', 'c-1', 'Sari', 'F', 3, now, now],
    },
  ]);

  const club = await db.queryOne<{ id: string; name: string }>('SELECT id, name FROM clubs WHERE id = ?', ['c-1']);
  expect(club).toEqual({ id: 'c-1', name: 'GOR Senayan' });

  const players = await db.query<{ id: string; name: string }>(
    'SELECT id, name FROM players WHERE club_id = ? ORDER BY id ASC',
    ['c-1'],
  );
  expect(players).toEqual([
    { id: 'p-1', name: 'Budi' },
    { id: 'p-2', name: 'Sari' },
  ]);

  // Atomic rollback check: second statement violates FK constraint -> first statement must roll back!
  await expect(
    db.batch([
      {
        sql: 'UPDATE clubs SET name = ? WHERE id = ?',
        params: ['SHOULD_ROLLBACK', 'c-1'],
      },
      {
        sql: 'INSERT INTO players (id, club_id, name, gender, skill_level, is_archived, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 0, ?, ?)',
        params: ['p-bad', 'non-existent-club', 'Bad', 'M', 3, now, now],
      },
    ]),
  ).rejects.toThrow();

  const afterRollback = await db.queryOne<{ name: string }>('SELECT name FROM clubs WHERE id = ?', [
    'c-1',
  ]);
  expect(afterRollback?.name).toBe('GOR Senayan');

  // Execute returns accurate changes count
  const upd = await db.execute('UPDATE players SET skill_level = ? WHERE id = ?', [5, 'p-1']);
  expect(upd.changes).toBe(1);

  const missing = await db.queryOne('SELECT id FROM players WHERE id = ?', ['does-not-exist']);
  expect(missing).toBeNull();

  // Payment accounts + session_payment_accounts CRUD & ON DELETE CASCADE parity (0003)
  await db.batch([
    {
      sql: `INSERT INTO sessions (
              id, club_id, title, status, format, gender_rule, schedule_mode,
              court_count, target_score, total_rounds,
              skill_balancing, avoid_repeats, fair_bench_rotation, per_court_queue,
              started_at, ended_at, created_at, updated_at
            ) VALUES (?, ?, ?, 'active', 'doubles', 'any', 'round_by_round', 1, 21, NULL, 1, 1, 1, 0, ?, NULL, ?, ?)`,
      params: ['s-pa-1', 'c-1', 'Friday Session', now, now, now],
    },
    {
      sql: `INSERT INTO payment_accounts (
              id, account_type, provider_name, account_number, account_holder,
              notes, is_default, sort_order, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      params: ['pa-1', 'bank', 'BCA', '1234567890', 'Budi Santoso', '', 1, 0, now, now],
    },
    {
      sql: `INSERT INTO payment_accounts (
              id, account_type, provider_name, account_number, account_holder,
              notes, is_default, sort_order, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      params: ['pa-2', 'ewallet', 'GoPay', '0812-3456-7890', 'Sari Dewi', 'Use note', 0, 1, now, now],
    },
    {
      sql: `INSERT INTO session_payment_accounts (
              session_id, payment_account_id, sort_order, created_at
            ) VALUES (?, ?, ?, ?)`,
      params: ['s-pa-1', 'pa-1', 0, now],
    },
    {
      sql: `INSERT INTO session_payment_accounts (
              session_id, payment_account_id, sort_order, created_at
            ) VALUES (?, ?, ?, ?)`,
      params: ['s-pa-1', 'pa-2', 1, now],
    },
  ]);

  const sessFlag = await db.queryOne<{ payment_accounts_customized: number }>(
    'SELECT payment_accounts_customized FROM sessions WHERE id = ?',
    ['s-pa-1'],
  );
  expect(Number(sessFlag?.payment_accounts_customized)).toBe(0);

  // Deleting payment_account cascades out of session_payment_accounts
  const delAccount = await db.execute('DELETE FROM payment_accounts WHERE id = ?', ['pa-1']);
  expect(delAccount.changes).toBe(1);
  const remainingLinks = await db.query<{ payment_account_id: string }>(
    'SELECT payment_account_id FROM session_payment_accounts WHERE session_id = ? ORDER BY sort_order ASC',
    ['s-pa-1'],
  );
  expect(remainingLinks).toEqual([{ payment_account_id: 'pa-2' }]);

  // Deleting session cascades out remaining session_payment_accounts rows
  const delSession = await db.execute('DELETE FROM sessions WHERE id = ?', ['s-pa-1']);
  expect(delSession.changes).toBe(1);
  const afterSessionDelete = await db.query<{ payment_account_id: string }>(
    'SELECT payment_account_id FROM session_payment_accounts WHERE session_id = ?',
    ['s-pa-1'],
  );
  expect(afterSessionDelete).toEqual([]);
}

describe('DbAdapter Parity & SQLite WAL Persistence', () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    for (const dir of tempDirs.splice(0)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('exhibits identical behavior across BetterSqliteAdapter and D1Adapter', async () => {
    const sqlite = new BetterSqliteAdapter(':memory:');
    await runMigrations(sqlite);
    await runAdapterParitySuite(sqlite);
    sqlite.close();

    const { d1, raw } = createSimulatedD1();
    const d1Adapter = new D1Adapter(d1);
    await runAdapterParitySuite(d1Adapter);
    raw.close();
  });

  it('configures WAL pragmas, runs migrations idempotently, and persists across close & reopen', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'brm-wal-test-'));
    tempDirs.push(tmpDir);
    const dbFile = path.join(tmpDir, 'nested', 'badminton.db');

    const db1 = new BetterSqliteAdapter(dbFile);
    expect(String(db1.pragma('journal_mode')).toLowerCase()).toBe('wal');
    expect(Number(db1.pragma('foreign_keys'))).toBe(1);
    expect(Number(db1.pragma('busy_timeout'))).toBe(5000);
    expect(Number(db1.pragma('synchronous'))).toBe(1); // NORMAL = 1

    const firstRun = await runMigrations(db1);
    expect(firstRun).toEqual([
      '0001_initial_schema.sql',
      '0002_per_court_queue.sql',
      '0003_payment_accounts.sql',
      '0004_multi_sport_padel.sql',
      '0005_umpire_scoreboard.sql',
    ]);

    const secondRun = await runMigrations(db1);
    expect(secondRun).toEqual([]);

    const now = '2026-12-14T12:00:00.000Z';
    await db1.execute(
      'INSERT INTO clubs (id, name, default_currency, created_at, updated_at) VALUES (?, ?, ?, ?, ?)',
      ['club-persist', 'PB Garuda', 'IDR', now, now],
    );
    db1.close();

    // Reopen fresh adapter against same file
    const db2 = new BetterSqliteAdapter(dbFile);
    const reRun = await runMigrations(db2);
    expect(reRun).toEqual([]);

    const row = await db2.queryOne<{ id: string; name: string }>(
      'SELECT id, name FROM clubs WHERE id = ?',
      ['club-persist'],
    );
    expect(row).toEqual({ id: 'club-persist', name: 'PB Garuda' });
    db2.close();
  });
});
