import type { DbAdapter, SqlParam, SqlStatement } from './adapter.js';

/**
 * Minimal structural interface matching Cloudflare Workers D1Database
 * so the codebase compiles strictly under both Node 22 and Workers runtimes.
 */
export interface D1ResultLike<T = Record<string, unknown>> {
  results?: T[];
  success?: boolean;
  meta?: {
    changes?: number;
  };
}

export interface D1PreparedStatementLike {
  bind(...values: unknown[]): D1PreparedStatementLike;
  all<T = Record<string, unknown>>(): Promise<D1ResultLike<T>>;
  first<T = Record<string, unknown>>(): Promise<T | null>;
  run(): Promise<D1ResultLike>;
}

export interface D1DatabaseLike {
  prepare(query: string): D1PreparedStatementLike;
  batch<T = Record<string, unknown>>(
    statements: D1PreparedStatementLike[],
  ): Promise<Array<D1ResultLike<T>>>;
}

export class D1Adapter implements DbAdapter {
  private readonly db: D1DatabaseLike;

  constructor(db: D1DatabaseLike) {
    this.db = db;
  }

  private bindStatement(sql: string, params?: SqlParam[]): D1PreparedStatementLike {
    const stmt = this.db.prepare(sql);
    if (params && params.length > 0) {
      return stmt.bind(...params);
    }
    return stmt;
  }

  async query<T = Record<string, unknown>>(sql: string, params?: SqlParam[]): Promise<T[]> {
    const res = await this.bindStatement(sql, params).all<T>();
    return res.results ?? [];
  }

  async queryOne<T = Record<string, unknown>>(sql: string, params?: SqlParam[]): Promise<T | null> {
    const row = await this.bindStatement(sql, params).first<T>();
    return row ?? null;
  }

  async execute(sql: string, params?: SqlParam[]): Promise<{ changes: number }> {
    const res = await this.bindStatement(sql, params).run();
    return { changes: res.meta?.changes ?? 0 };
  }

  async batch(statements: SqlStatement[]): Promise<void> {
    if (statements.length === 0) return;
    const prepared = statements.map((s) => this.bindStatement(s.sql, s.params));
    await this.db.batch(prepared);
  }
}
