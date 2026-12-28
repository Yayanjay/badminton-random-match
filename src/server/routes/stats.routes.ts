import { Hono } from 'hono';
import { AppError, type SessionFormat } from '../../shared/types.js';
import { parseSportFilterQuery } from '../../shared/validation.js';
import type { StatsRepository } from '../repositories/stats.repo.js';

export function createStatsRoutes(deps: { statsRepo: StatsRepository }) {
  const routes = new Hono();

  // Public GET /api/stats/leaderboard?clubId=&format=doubles|singles|all&sport=badminton|padel|all
  routes.get('/stats/leaderboard', async (c) => {
    const clubId = c.req.query('clubId') || undefined;
    const rawFormat = c.req.query('format') || 'all';
    const sport = parseSportFilterQuery(c.req.query('sport'));

    if (rawFormat !== 'all' && rawFormat !== 'doubles' && rawFormat !== 'singles') {
      throw new AppError(
        400,
        'VALIDATION_ERROR',
        'format must be "doubles", "singles", or "all".',
        { field: 'format' },
      );
    }

    const format = rawFormat as SessionFormat | 'all';
    const leaderboard = await deps.statsRepo.getAllTimeLeaderboard({ clubId, format, sport });
    return c.json({ sport, format, clubId: clubId ?? null, leaderboard }, 200);
  });

  return routes;
}
