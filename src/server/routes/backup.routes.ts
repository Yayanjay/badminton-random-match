import { Hono, type MiddlewareHandler } from 'hono';
import { AppError } from '../../shared/types.js';
import { MAX_BACKUP_BYTES, validateBackupEnvelope } from '../../shared/validation.js';
import { readBoundedBody } from '../http/body-limit.js';
import type { BackupRepository } from '../repositories/backup.repo.js';

const noStore: MiddlewareHandler = async (c, next) => {
  c.header('Cache-Control', 'no-store');
  await next();
  c.header('Cache-Control', 'no-store');
};

export function createBackupRoutes(deps: {
  backupRepo: BackupRepository;
  hostGuard: MiddlewareHandler;
  nowIso: () => string;
}) {
  const routes = new Hono();

  // Host GET /api/backup/export
  routes.get('/backup/export', noStore, deps.hostGuard, async (c) => {
    const nowIso = deps.nowIso();
    const datePart = nowIso.slice(0, 10);
    const envelope = await deps.backupRepo.exportBackup(nowIso);

    c.header('Content-Disposition', `attachment; filename="brm-backup-${datePart}.json"`);
    c.header('Cache-Control', 'no-store');
    return c.json(envelope, 200);
  });

  // Host POST /api/backup/import
  routes.post('/backup/import', noStore, deps.hostGuard, async (c) => {
    // SEC-03: Fast-reject oversized Content-Length and stream-read with immediate
    // reader cancellation once cumulative bytes exceed MAX_BACKUP_BYTES (5 MB).
    const rawBytes = await readBoundedBody(
      c.req.raw,
      MAX_BACKUP_BYTES,
      'Backup file exceeds the 5 MB limit.',
    );

    let parsed: unknown;
    try {
      const text = new TextDecoder('utf-8', { fatal: true }).decode(rawBytes);
      parsed = JSON.parse(text);
    } catch {
      throw new AppError(400, 'BACKUP_INVALID', 'Backup file is not valid UTF-8 JSON.');
    }

    const validated = validateBackupEnvelope(parsed);
    const counts = await deps.backupRepo.importBackupAtomic(validated);

    c.header('Cache-Control', 'no-store');
    return c.json({ ok: true, counts }, 200);
  });

  return routes;
}
