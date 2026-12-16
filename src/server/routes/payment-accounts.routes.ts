import { Hono, type MiddlewareHandler } from 'hono';
import { AppError } from '../../shared/types.js';
import {
  validateCreatePaymentAccount,
  validateSetSessionPaymentAccountsInput,
  validateUpdatePaymentAccount,
} from '../../shared/validation.js';
import type { PaymentAccountsRepository } from '../repositories/payment-accounts.repo.js';

async function readJsonBody(req: { json: () => Promise<unknown> }): Promise<unknown> {
  try {
    return await req.json();
  } catch {
    throw new AppError(400, 'VALIDATION_ERROR', 'Request body must be valid JSON.');
  }
}

const noStore: MiddlewareHandler = async (c, next) => {
  c.header('Cache-Control', 'no-store');
  await next();
  c.header('Cache-Control', 'no-store');
};

export function createPaymentAccountsRoutes(deps: {
  paymentAccountsRepo: PaymentAccountsRepository;
  hostGuard: MiddlewareHandler;
  nowIso: () => string;
}) {
  const routes = new Hono();

  // Host GET /api/payment-accounts
  routes.get('/payment-accounts', noStore, deps.hostGuard, async (c) => {
    const accounts = await deps.paymentAccountsRepo.listAll();
    return c.json({ accounts }, 200);
  });

  // Host POST /api/payment-accounts
  routes.post('/payment-accounts', noStore, deps.hostGuard, async (c) => {
    const input = validateCreatePaymentAccount(await readJsonBody(c.req));
    const account = await deps.paymentAccountsRepo.create(input, deps.nowIso());
    return c.json({ account }, 201);
  });

  // Host PATCH /api/payment-accounts/:accountId
  routes.patch('/payment-accounts/:accountId', noStore, deps.hostGuard, async (c) => {
    const accountId = c.req.param('accountId');
    const input = validateUpdatePaymentAccount(await readJsonBody(c.req));
    const account = await deps.paymentAccountsRepo.update(accountId, input, deps.nowIso());
    if (!account) {
      throw new AppError(404, 'NOT_FOUND', 'Payment account not found.');
    }
    return c.json({ account }, 200);
  });

  // Host DELETE /api/payment-accounts/:accountId
  routes.delete('/payment-accounts/:accountId', noStore, deps.hostGuard, async (c) => {
    const accountId = c.req.param('accountId');
    const deleted = await deps.paymentAccountsRepo.delete(accountId);
    if (!deleted) {
      throw new AppError(404, 'NOT_FOUND', 'Payment account not found.');
    }
    return c.body(null, 204);
  });

  // Host GET /api/sessions/:id/expense/payment-accounts
  routes.get('/sessions/:id/expense/payment-accounts', noStore, deps.hostGuard, async (c) => {
    const sessionId = c.req.param('id');
    const result = await deps.paymentAccountsRepo.getSessionSelection(sessionId);
    if (!result) {
      throw new AppError(404, 'NOT_FOUND', 'Session not found.');
    }
    return c.json(result, 200);
  });

  // Host PUT /api/sessions/:id/expense/payment-accounts
  routes.put('/sessions/:id/expense/payment-accounts', noStore, deps.hostGuard, async (c) => {
    const sessionId = c.req.param('id');
    const input = validateSetSessionPaymentAccountsInput(await readJsonBody(c.req));
    const result = await deps.paymentAccountsRepo.setSessionSelection(
      sessionId,
      input.accountIds,
      deps.nowIso(),
    );
    if (!result) {
      throw new AppError(404, 'NOT_FOUND', 'Session not found.');
    }
    return c.json(result, 200);
  });

  return routes;
}
