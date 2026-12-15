export type SqlParam = string | number | null;

export interface SqlStatement {
  sql: string;
  params?: SqlParam[];
}

export interface DbAdapter {
  /** Execute a SELECT returning all matching rows */
  query<T = Record<string, unknown>>(sql: string, params?: SqlParam[]): Promise<T[]>;

  /** Execute a SELECT returning the first row or null */
  queryOne<T = Record<string, unknown>>(sql: string, params?: SqlParam[]): Promise<T | null>;

  /** Execute a single INSERT / UPDATE / DELETE */
  execute(sql: string, params?: SqlParam[]): Promise<{ changes: number }>;

  /**
   * Execute multiple statements atomically in one transaction.
   * - Cloudflare D1: maps to env.DB.batch([...])
   * - VPS SQLite: wraps in db.transaction(() => { ... }).immediate() (BEGIN IMMEDIATE)
   */
  batch(statements: SqlStatement[]): Promise<void>;
}

/**
 * Helper to build a safe fixed-placeholder IN (?, ?, ...) list.
 * Never interpolates user values into SQL.
 */
export function buildPlaceholders(count: number): string {
  if (!Number.isInteger(count) || count <= 0) {
    throw new Error('Placeholder count must be a positive integer.');
  }
  return Array.from({ length: count }, () => '?').join(', ');
}
