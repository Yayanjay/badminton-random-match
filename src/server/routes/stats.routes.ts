import { Hono } from 'hono';
import { AppError, type SessionFormat } from '../../shared/types.js';
import type { StatsRepository } from '../repositories/stats.repo.js';

export function createStatsRoutes(deps: { statsRepo: StatsRepository }) {
  const routes = new Hono();

  // Public GET /api/stats/leaderboard?clubId=&format=doubles|singles|all
  routes.get('/stats/leaderboard', async (c) => {
    const clubId = c.req.query('clubId') || undefined;
    const rawFormat = c.req.query('format') || 'all';

    if (rawFormat !== 'all' && rawFormat !== 'doubles' && rawFormat !== 'singles') {
      throw new AppError(
        400,
        'VALIDATION_ERROR',
        'format must be "doubles", "singles", or "all".',
        { field: 'format' },
      );
    }

    const format = rawFormat as SessionFormat | 'all';
    const leaderboard = await deps.statsRepo.getAllTimeLeaderboard({ clubId, format });
    return c.json({ format, clubId: clubId ?? null, leaderboard }, 200);
  });

  return routes;
}
