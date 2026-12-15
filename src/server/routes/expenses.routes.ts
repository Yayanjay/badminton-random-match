import { Hono, type MiddlewareHandler } from 'hono';
import { AppError } from '../../shared/types.js';
import {
  validateUpdateExpenseParticipant,
  validateUpsertExpense,
} from '../../shared/validation.js';
import type { ExpensesRepository } from '../repositories/expenses.repo.js';

async function readJsonBody(req: { json: () => Promise<unknown> }): Promise<unknown> {
  try {
    return await req.json();
  } catch {
    throw new AppError(400, 'VALIDATION_ERROR', 'Request body must be valid JSON.');
  }
}

export function createExpensesRoutes(deps: {
  expensesRepo: ExpensesRepository;
  hostGuard: MiddlewareHandler;
  nowIso: () => string;
}) {
  const routes = new Hono();

  // Public GET /api/sessions/:id/expense
  routes.get('/sessions/:id/expense', async (c) => {
    const sessionId = c.req.param('id');
    const result = await deps.expensesRepo.getSessionExpense(sessionId);
    return c.json(result, 200);
  });

  // Host PUT /api/sessions/:id/expense
  routes.put('/sessions/:id/expense', deps.hostGuard, async (c) => {
    const sessionId = c.req.param('id');
    const input = validateUpsertExpense(await readJsonBody(c.req));
    const result = await deps.expensesRepo.upsertSessionExpense(sessionId, input, deps.nowIso());
    return c.json(result, 200);
  });

  // Host PATCH /api/sessions/:id/expense/participants/:spId
  routes.patch('/sessions/:id/expense/participants/:spId', deps.hostGuard, async (c) => {
    const sessionId = c.req.param('id');
    const spId = c.req.param('spId');
    const input = validateUpdateExpenseParticipant(await readJsonBody(c.req));
    const result = await deps.expensesRepo.updateExpenseParticipant(
      sessionId,
      spId,
      input,
      deps.nowIso(),
    );
    return c.json(result, 200);
  });

  return routes;
}
