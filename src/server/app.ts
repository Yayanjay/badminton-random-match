import { Hono, type Context, type MiddlewareHandler } from 'hono';
import { AppError } from '../shared/types.js';
import {
  requireHostAuth,
  securityHeadersMiddleware,
  type AuthConfig,
} from './auth/middleware.js';
import { extractClientIp, SlidingWindowRateLimiter } from './auth/rate-limit.js';
import type { DbAdapter } from './db/adapter.js';
import {
  API_JSON_MAX_BYTES,
  AUTH_UNLOCK_MAX_BYTES,
  bodyLimitMiddleware,
} from './http/body-limit.js';
import { BackupRepository } from './repositories/backup.repo.js';
import { ClubsRepository } from './repositories/clubs.repo.js';
import { ExpensesRepository } from './repositories/expenses.repo.js';
import { PaymentAccountsRepository } from './repositories/payment-accounts.repo.js';
import { RoundsRepository } from './repositories/rounds.repo.js';
import { SessionsRepository } from './repositories/sessions.repo.js';
import { StatsRepository } from './repositories/stats.repo.js';
import { createAuthRoutes, type ClientIpResolver } from './routes/auth.routes.js';
import { createBackupRoutes } from './routes/backup.routes.js';
import { createClubsRoutes } from './routes/clubs.routes.js';
import { createExpensesRoutes } from './routes/expenses.routes.js';
import { createPaymentAccountsRoutes } from './routes/payment-accounts.routes.js';
import { createRoundsRoutes } from './routes/rounds.routes.js';
import { createSessionsRoutes } from './routes/sessions.routes.js';
import { createStatsRoutes } from './routes/stats.routes.js';
import { createUmpireRoutes } from './routes/umpire.routes.js';

export type { ClientIpResolver };

export interface CreateAppDeps {
  db: DbAdapter;
  hostPin?: string;
  sessionSecret?: string;
  rateLimiter?: SlidingWindowRateLimiter;
  now?: () => number;
  trustProxy?: boolean;
  clientIpResolver?: ClientIpResolver;
}

function readSocketRemoteAddress(c: Context): string | undefined {
  const env = c.env as
    | {
        server?: { incoming?: { socket?: { remoteAddress?: string } } };
        incoming?: { socket?: { remoteAddress?: string } };
      }
    | undefined;
  return env?.server?.incoming?.socket?.remoteAddress ?? env?.incoming?.socket?.remoteAddress;
}

export function createApp(deps: CreateAppDeps): Hono {
  const app = new Hono();
  const rateLimiter = deps.rateLimiter ?? new SlidingWindowRateLimiter();
  const nowFn = deps.now ?? (() => Date.now());
  const nowIso = () => new Date(nowFn()).toISOString();
  const trustProxy = deps.trustProxy === true;
  const normalizedHostPin = typeof deps.hostPin === 'string' ? deps.hostPin.trim() : undefined;

  const clientIpResolver: ClientIpResolver =
    deps.clientIpResolver ??
    ((c) =>
      extractClientIp(c.req.raw.headers, {
        trustMode: trustProxy ? 'proxy' : 'none',
        fallbackIp: readSocketRemoteAddress(c),
      }));

  const authConfig: AuthConfig = {
    hostPin: normalizedHostPin,
    sessionSecret: deps.sessionSecret,
    now: nowFn,
    trustProxy,
  };
  const hostGuard = requireHostAuth(authConfig);

  // Repositories
  const clubsRepo = new ClubsRepository(deps.db);
  const sessionsRepo = new SessionsRepository(deps.db);
  const roundsRepo = new RoundsRepository(deps.db);
  const expensesRepo = new ExpensesRepository(deps.db);
  const paymentAccountsRepo = new PaymentAccountsRepository(deps.db);
  const statsRepo = new StatsRepository(deps.db);
  const backupRepo = new BackupRepository(deps.db);

  // Security headers on all responses (including error responses)
  app.use('*', securityHeadersMiddleware({ trustProxy }));

  // Prevent caching of all auth and umpire/live mutation responses (including 4xx/5xx)
  const noStoreMiddleware: MiddlewareHandler = async (c, next) => {
    await next();
    c.header('Cache-Control', 'no-store');
  };
  app.use('/api/auth/*', noStoreMiddleware);
  app.use('/api/sessions/:id/umpire-pin', noStoreMiddleware);
  app.use('/api/sessions/:id/umpire/*', noStoreMiddleware);
  app.use('/api/matches/:matchId/live-score', noStoreMiddleware);
  app.use('/api/matches/:matchId/finish-live', noStoreMiddleware);

  // SEC-02: Strict 4 KB cap on unauthenticated PIN unlock endpoints
  app.use(
    '/api/auth/unlock',
    bodyLimitMiddleware({
      maxBytes: AUTH_UNLOCK_MAX_BYTES,
      errorMessage: 'Request body exceeds the 4 KB limit.',
    }),
  );
  app.use(
    '/api/sessions/:id/umpire/unlock',
    bodyLimitMiddleware({
      maxBytes: AUTH_UNLOCK_MAX_BYTES,
      errorMessage: 'Request body exceeds the 4 KB limit.',
    }),
  );

  // SEC-02: 256 KB cap on all other standard JSON write endpoints
  // (excludes /api/backup/import which enforces its own 5 MB streaming cap)
  app.use(
    '/api/*',
    bodyLimitMiddleware({
      maxBytes: API_JSON_MAX_BYTES,
      errorMessage: 'Request body exceeds the 256 KB limit.',
      skip: (c) =>
        c.req.path === '/api/auth/unlock' ||
        c.req.path === '/api/backup/import' ||
        /^\/api\/sessions\/[^/]+\/umpire\/unlock$/.test(c.req.path),
    }),
  );

  // Healthcheck
  app.get('/api/health', (c) => c.json({ ok: true }, 200));

  // Mount API routes
  app.route('/api/auth', createAuthRoutes({ authConfig, rateLimiter, clientIpResolver }));
  app.route('/api', createClubsRoutes({ clubsRepo, hostGuard, nowIso }));
  app.route(
    '/api',
    createSessionsRoutes({
      clubsRepo,
      sessionsRepo,
      roundsRepo,
      expensesRepo,
      statsRepo,
      hostGuard,
      nowIso,
    }),
  );
  app.route('/api', createRoundsRoutes({ sessionsRepo, roundsRepo, statsRepo, hostGuard, nowIso }));
  app.route(
    '/api',
    createUmpireRoutes({
      sessionsRepo,
      roundsRepo,
      statsRepo,
      authConfig,
      hostGuard,
      rateLimiter,
      clientIpResolver,
      nowMs: nowFn,
      nowIso,
    }),
  );
  app.route('/api', createExpensesRoutes({ expensesRepo, hostGuard, nowIso }));
  app.route('/api', createPaymentAccountsRoutes({ paymentAccountsRepo, hostGuard, nowIso }));
  app.route('/api', createStatsRoutes({ statsRepo }));
  app.route('/api', createBackupRoutes({ backupRepo, hostGuard, nowIso }));

  // 404 handler for unknown /api/* routes
  app.notFound((c) => {
    if (c.req.path.startsWith('/api')) {
      return c.json(
        {
          error: {
            code: 'NOT_FOUND',
            message: 'API endpoint not found.',
          },
        },
        404,
      );
    }
    return c.text('Not Found', 404);
  });

  // Global error handler returning standard { error: { code, message, details? } } envelope
  app.onError((err, c) => {
    if (err instanceof AppError) {
      return c.json(
        err.toEnvelope(),
        err.status as 400 | 401 | 403 | 404 | 409 | 413 | 429 | 500 | 503,
      );
    }

    // Never leak internal SQL errors or secrets
    return c.json(
      {
        error: {
          code: 'INTERNAL_ERROR',
          message: 'An unexpected internal error occurred.',
        },
      },
      500,
    );
  });

  return app;
}
