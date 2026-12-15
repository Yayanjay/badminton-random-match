import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { BetterSqliteAdapter } from './sqlite-adapter.js';

export function resolveMigrationsDir(): string {
  const cwdCandidate = path.resolve(process.cwd(), 'migrations');
  if (fs.existsSync(cwdCandidate)) {
    return cwdCandidate;
  }
  const currentFile = fileURLToPath(import.meta.url);
  return path.resolve(path.dirname(currentFile), '../../../migrations');
}

export async function runMigrations(
  adapter: BetterSqliteAdapter,
  migrationsDir = resolveMigrationsDir(),
): Promise<string[]> {
  await adapter.execute(
    `CREATE TABLE IF NOT EXISTS _migrations (
      name TEXT PRIMARY KEY,
      applied_at TEXT NOT NULL
    )`,
  );

  const appliedRows = await adapter.query<{ name: string }>(
    'SELECT name FROM _migrations ORDER BY name ASC',
  );
  const appliedSet = new Set(appliedRows.map((r) => r.name));

  if (!fs.existsSync(migrationsDir)) {
    throw new Error(`Migrations directory not found: ${migrationsDir}`);
  }

  const files = fs
    .readdirSync(migrationsDir)
    .filter((f) => f.endsWith('.sql'))
    .sort((a, b) => a.localeCompare(b));

  const newlyApplied: string[] = [];

  for (const file of files) {
    if (appliedSet.has(file)) continue;
    const sql = fs.readFileSync(path.join(migrationsDir, file), 'utf8');
    adapter.execMigrationSql(sql);
    await adapter.execute('INSERT INTO _migrations (name, applied_at) VALUES (?, ?)', [
      file,
      new Date().toISOString(),
    ]);
    newlyApplied.push(file);
  }

  return newlyApplied;
}

// Allow running directly via `npm run migrate`
const isDirectExecution =
  process.argv[1] !== undefined &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isDirectExecution) {
  const dbPath = process.env.DB_PATH || './data/badminton.db';
  const adapter = new BetterSqliteAdapter(dbPath);
  runMigrations(adapter)
    .then((applied) => {
      if (applied.length === 0) {
        console.log('Migrations up to date.');
      } else {
        console.log(`Applied migrations: ${applied.join(', ')}`);
      }
    })
    .catch((err: unknown) => {
      console.error('Migration failed:', err);
      process.exitCode = 1;
    })
    .finally(() => {
      adapter.close();
    });
}
