import { Hono, type MiddlewareHandler } from 'hono';
import { AppError } from '../../shared/types.js';
import {
  validateCreateClub,
  validateCreatePlayers,
  validateUpdateClub,
  validateUpdatePlayer,
} from '../../shared/validation.js';
import type { ClubsRepository } from '../repositories/clubs.repo.js';

async function readJsonBody(req: { json: () => Promise<unknown> }): Promise<unknown> {
  try {
    return await req.json();
  } catch {
    throw new AppError(400, 'VALIDATION_ERROR', 'Request body must be valid JSON.');
  }
}

export function createClubsRoutes(deps: {
  clubsRepo: ClubsRepository;
  hostGuard: MiddlewareHandler;
  nowIso: () => string;
}) {
  const routes = new Hono();

  // Public GETs
  routes.get('/clubs', async (c) => {
    const clubs = await deps.clubsRepo.listClubs();
    return c.json({ clubs }, 200);
  });

  routes.get('/clubs/:clubId/players', async (c) => {
    const clubId = c.req.param('clubId');
    const includeArchived = c.req.query('includeArchived') === 'true';
    const players = await deps.clubsRepo.listClubPlayers(clubId, includeArchived);
    return c.json({ players }, 200);
  });

  // Host-protected writes
  routes.post('/clubs', deps.hostGuard, async (c) => {
    const input = validateCreateClub(await readJsonBody(c.req));
    const club = await deps.clubsRepo.createClub(input, deps.nowIso());
    return c.json({ club }, 201);
  });

  routes.patch('/clubs/:clubId', deps.hostGuard, async (c) => {
    const clubId = c.req.param('clubId');
    const input = validateUpdateClub(await readJsonBody(c.req));
    const club = await deps.clubsRepo.updateClub(clubId, input, deps.nowIso());
    return c.json({ club }, 200);
  });

  routes.delete('/clubs/:clubId', deps.hostGuard, async (c) => {
    const clubId = c.req.param('clubId');
    const deleted = await deps.clubsRepo.deleteClub(clubId);
    if (!deleted) {
      throw new AppError(404, 'NOT_FOUND', 'Club not found.');
    }
    return c.body(null, 204);
  });

  routes.post('/clubs/:clubId/players', deps.hostGuard, async (c) => {
    const clubId = c.req.param('clubId');
    const { isBatch, players: playerInputs } = validateCreatePlayers(await readJsonBody(c.req));
    const created = await deps.clubsRepo.createPlayers(clubId, playerInputs, deps.nowIso());
    if (isBatch) {
      return c.json({ players: created }, 201);
    }
    return c.json({ player: created[0], players: created }, 201);
  });

  routes.patch('/players/:playerId', deps.hostGuard, async (c) => {
    const playerId = c.req.param('playerId');
    const input = validateUpdatePlayer(await readJsonBody(c.req));
    const player = await deps.clubsRepo.updatePlayer(playerId, input, deps.nowIso());
    return c.json({ player }, 200);
  });

  routes.delete('/players/:playerId', deps.hostGuard, async (c) => {
    const playerId = c.req.param('playerId');
    const handled = await deps.clubsRepo.deleteOrArchivePlayer(playerId, deps.nowIso());
    if (!handled) {
      throw new AppError(404, 'NOT_FOUND', 'Player not found.');
    }
    return c.body(null, 204);
  });

  return routes;
}
