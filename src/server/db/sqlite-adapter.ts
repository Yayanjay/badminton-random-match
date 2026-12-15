import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import type { DbAdapter, SqlParam, SqlStatement } from './adapter.js';

export class BetterSqliteAdapter implements DbAdapter {
  private readonly db: Database.Database;

  constructor(dbPath: string) {
    if (dbPath !== ':memory:') {
      const dir = path.dirname(path.resolve(dbPath));
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }
    }

    this.db = new Database(dbPath);
    // Startup pragmas required by ARCHITECTURE.md
    this.db.pragma('journal_mode = WAL');
    this.db.pragma('synchronous = NORMAL');
    this.db.pragma('foreign_keys = ON');
    this.db.pragma('busy_timeout = 5000');
  }

  async query<T = Record<string, unknown>>(sql: string, params?: SqlParam[]): Promise<T[]> {
    const stmt = this.db.prepare(sql);
    const rows = params && params.length > 0 ? stmt.all(...params) : stmt.all();
    return rows as T[];
  }

  async queryOne<T = Record<string, unknown>>(sql: string, params?: SqlParam[]): Promise<T | null> {
    const stmt = this.db.prepare(sql);
    const row = params && params.length > 0 ? stmt.get(...params) : stmt.get();
    return (row as T | undefined) ?? null;
  }

  async execute(sql: string, params?: SqlParam[]): Promise<{ changes: number }> {
    const stmt = this.db.prepare(sql);
    const info = params && params.length > 0 ? stmt.run(...params) : stmt.run();
    return { changes: Number(info.changes) };
  }

  async batch(statements: SqlStatement[]): Promise<void> {
    if (statements.length === 0) return;
    const runAll = this.db.transaction((stmts: SqlStatement[]) => {
      for (const s of stmts) {
        const stmt = this.db.prepare(s.sql);
        if (s.params && s.params.length > 0) {
          stmt.run(...s.params);
        } else {
          stmt.run();
        }
      }
    });
    runAll.immediate(statements);
  }

  /** Execute raw multi-statement DDL (used exclusively by the local migration runner). */
  execMigrationSql(sql: string): void {
    const runMigration = this.db.transaction(() => {
      this.db.exec(sql);
    });
    runMigration.immediate();
  }

  /** Read a SQLite pragma value (useful for tests/diagnostics). */
  pragma(name: string): unknown {
    return this.db.pragma(name, { simple: true });
  }

  close(): void {
    this.db.close();
  }
}
