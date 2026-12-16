import { afterEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/server/app.js';
import { SlidingWindowRateLimiter } from '../src/server/auth/rate-limit.js';
import { runMigrations } from '../src/server/db/migrate.js';
import { BetterSqliteAdapter } from '../src/server/db/sqlite-adapter.js';
import type {
  BackupEnvelopeV1,
  PaymentAccountDto,
  SessionPaymentAccountsResponse,
  SessionSnapshotDto,
} from '../src/shared/types.js';

async function setupTestApp(opts?: { hostPin?: string; now?: () => number }) {
  const db = new BetterSqliteAdapter(':memory:');
  await runMigrations(db);
  let tick = 1_765_800_000_000;
  const now = opts?.now ?? (() => (tick += 1000));
  const app = createApp({
    db,
    hostPin: opts && 'hostPin' in opts ? opts.hostPin : '246810',
    sessionSecret: 'test-payment-accounts-secret',
    rateLimiter: new SlidingWindowRateLimiter(),
    now,
  });
  return { app, db };
}

async function unlockHost(app: ReturnType<typeof createApp>, pin = '246810'): Promise<string> {
  const res = await app.request('http://localhost/api/auth/unlock', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ pin }),
  });
  expect(res.status).toBe(200);
  const setCookie = res.headers.get('set-cookie') ?? '';
  return setCookie.split(';')[0] ?? '';
}

async function createSampleSession(
  app: ReturnType<typeof createApp>,
  cookie: string,
  title = 'Friday Night Badminton',
): Promise<SessionSnapshotDto> {
  const res = await app.request('/api/sessions', {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie },
    body: JSON.stringify({
      title,
      format: 'doubles',
      scheduleMode: 'round_by_round',
      courtCount: 1,
      players: [
        { displayName: 'Alice', gender: 'F', skillLevel: 4 },
        { displayName: 'Bob', gender: 'M', skillLevel: 4 },
        { displayName: 'Charlie', gender: 'M', skillLevel: 3 },
        { displayName: 'Diana', gender: 'F', skillLevel: 3 },
      ],
    }),
  });
  expect(res.status).toBe(201);
  return (await res.json()) as SessionSnapshotDto;
}

describe('Multiple Payment Accounts API (ZAY-56)', () => {
  const openDbs: BetterSqliteAdapter[] = [];

  afterEach(() => {
    for (const db of openDbs.splice(0)) {
      db.close();
    }
  });

  describe('Auth guards (401 / 503) & Cache-Control: no-store', () => {
    it('returns 401 UNAUTHORIZED without Host cookie on all 6 endpoints', async () => {
      const { app, db } = await setupTestApp();
      openDbs.push(db);
      const cookie = await unlockHost(app);
      const snapshot = await createSampleSession(app, cookie);

      const requests: Array<[string, RequestInit?]> = [
        ['/api/payment-accounts', { method: 'GET' }],
        [
          '/api/payment-accounts',
          {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({
              accountType: 'bank',
              providerName: 'BCA',
              accountNumber: '1234567890',
              accountHolder: 'Budi Santoso',
            }),
          },
        ],
        [
          '/api/payment-accounts/acc-1',
          {
            method: 'PATCH',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ providerName: 'Mandiri' }),
          },
        ],
        ['/api/payment-accounts/acc-1', { method: 'DELETE' }],
        [`/api/sessions/${snapshot.session.id}/expense/payment-accounts`, { method: 'GET' }],
        [
          `/api/sessions/${snapshot.session.id}/expense/payment-accounts`,
          {
            method: 'PUT',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ accountIds: [] }),
          },
        ],
      ];

      for (const [path, init] of requests) {
        const res = await app.request(path, init);
        expect(res.status, `${init?.method ?? 'GET'} ${path}`).toBe(401);
        expect(res.headers.get('cache-control')).toBe('no-store');
        const body = await res.json();
        expect(body.error.code).toBe('UNAUTHORIZED');
      }
    });

    it('fails closed with 503 HOST_PIN_NOT_CONFIGURED on all 6 endpoints when HOST_PIN is unset', async () => {
      const { app, db } = await setupTestApp({ hostPin: undefined });
      openDbs.push(db);

      const requests: Array<[string, RequestInit?]> = [
        ['/api/payment-accounts', { method: 'GET' }],
        [
          '/api/payment-accounts',
          {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({
              accountType: 'bank',
              providerName: 'BCA',
              accountNumber: '1234567890',
              accountHolder: 'Budi Santoso',
            }),
          },
        ],
        [
          '/api/payment-accounts/acc-1',
          {
            method: 'PATCH',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ providerName: 'Mandiri' }),
          },
        ],
        ['/api/payment-accounts/acc-1', { method: 'DELETE' }],
        ['/api/sessions/any-session/expense/payment-accounts', { method: 'GET' }],
        [
          '/api/sessions/any-session/expense/payment-accounts',
          {
            method: 'PUT',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ accountIds: [] }),
          },
        ],
      ];

      for (const [path, init] of requests) {
        const res = await app.request(path, init);
        expect(res.status, `${init?.method ?? 'GET'} ${path}`).toBe(503);
        expect(res.headers.get('cache-control')).toBe('no-store');
        const body = await res.json();
        expect(body.error.code).toBe('HOST_PIN_NOT_CONFIGURED');
      }
    });

    it('emits Cache-Control: no-store on all 6 authorized endpoints', async () => {
      const { app, db } = await setupTestApp();
      openDbs.push(db);
      const cookie = await unlockHost(app);
      const authHeaders = { 'content-type': 'application/json', cookie };
      const snapshot = await createSampleSession(app, cookie);

      const postRes = await app.request('/api/payment-accounts', {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({
          accountType: 'bank',
          providerName: 'BCA',
          accountNumber: '1234567890',
          accountHolder: 'Budi Santoso',
        }),
      });
      expect(postRes.status).toBe(201);
      expect(postRes.headers.get('cache-control')).toBe('no-store');
      const { account } = (await postRes.json()) as { account: PaymentAccountDto };

      const listRes = await app.request('/api/payment-accounts', { headers: { cookie } });
      expect(listRes.status).toBe(200);
      expect(listRes.headers.get('cache-control')).toBe('no-store');

      const patchRes = await app.request(`/api/payment-accounts/${account.id}`, {
        method: 'PATCH',
        headers: authHeaders,
        body: JSON.stringify({ notes: 'Treasurer BCA' }),
      });
      expect(patchRes.status).toBe(200);
      expect(patchRes.headers.get('cache-control')).toBe('no-store');

      const getSelRes = await app.request(
        `/api/sessions/${snapshot.session.id}/expense/payment-accounts`,
        { headers: { cookie } },
      );
      expect(getSelRes.status).toBe(200);
      expect(getSelRes.headers.get('cache-control')).toBe('no-store');

      const putSelRes = await app.request(
        `/api/sessions/${snapshot.session.id}/expense/payment-accounts`,
        {
          method: 'PUT',
          headers: authHeaders,
          body: JSON.stringify({ accountIds: [account.id] }),
        },
      );
      expect(putSelRes.status).toBe(200);
      expect(putSelRes.headers.get('cache-control')).toBe('no-store');

      const delRes = await app.request(`/api/payment-accounts/${account.id}`, {
        method: 'DELETE',
        headers: { cookie },
      });
      expect(delRes.status).toBe(204);
      expect(delRes.headers.get('cache-control')).toBe('no-store');
    });
  });

  describe('Privacy invariant — zero PII leakage on public endpoints', () => {
    it('never exposes payment account numbers, holder names, or selection fields on public session/expense endpoints', async () => {
      const { app, db } = await setupTestApp();
      openDbs.push(db);
      const cookie = await unlockHost(app);
      const authHeaders = { 'content-type': 'application/json', cookie };

      const snapshot = await createSampleSession(app, cookie);
      const sessionId = snapshot.session.id;

      // Create bank + e-wallet accounts with unique PII markers
      const bankRes = await app.request('/api/payment-accounts', {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({
          accountType: 'bank',
          providerName: 'BankSecretBCA',
          accountNumber: '9988-7766-5544',
          accountHolder: 'Treasurer Secret Budi',
          notes: 'Secret transfer memo',
          isDefault: true,
        }),
      });
      expect(bankRes.status).toBe(201);
      const { account: bankAcc } = (await bankRes.json()) as { account: PaymentAccountDto };

      // Configure session expense and explicitly select the payment account
      const expPut = await app.request(`/api/sessions/${sessionId}/expense`, {
        method: 'PUT',
        headers: authHeaders,
        body: JSON.stringify({
          currency: 'IDR',
          courtFee: 200000,
          shuttlecockMode: 'unit',
          shuttlecockQty: 5,
          shuttlecockUnitPrice: 12000,
          extraFee: 0,
          notes: 'Court 1',
        }),
      });
      expect(expPut.status).toBe(200);

      const selPut = await app.request(`/api/sessions/${sessionId}/expense/payment-accounts`, {
        method: 'PUT',
        headers: authHeaders,
        body: JSON.stringify({ accountIds: [bankAcc.id] }),
      });
      expect(selPut.status).toBe(200);

      // Inspect all public endpoints (both unauthenticated and with cookie)
      const publicPaths = [
        `/api/sessions/${sessionId}`,
        '/api/sessions/active',
        '/api/sessions',
        `/api/sessions/${sessionId}/expense`,
      ];

      const forbiddenSubstrings = [
        '9988-7766-5544',
        'Treasurer Secret Budi',
        'BankSecretBCA',
        'Secret transfer memo',
        bankAcc.id,
        'paymentAccounts',
        'selectedAccounts',
        'selectedAccountIds',
        'paymentAccountsCustomized',
        'payment_accounts_customized',
        'usesDefaultFallback',
      ];

      for (const path of publicPaths) {
        for (const headers of [undefined, { cookie }]) {
          const res = await app.request(path, { headers });
          expect(res.status, path).toBe(200);
          const rawText = await res.text();
          for (const marker of forbiddenSubstrings) {
            expect(rawText, `${path} leaked "${marker}"`).not.toContain(marker);
          }
        }
      }
    });
  });

  describe('CRUD, validation rules, and max-20 cap', () => {
    it('supports full CRUD, ordering, 404s, strict validation, and max 20 accounts cap', async () => {
      const { app, db } = await setupTestApp();
      openDbs.push(db);
      const cookie = await unlockHost(app);
      const authHeaders = { 'content-type': 'application/json', cookie };

      // Create bank account (defaults: isDefault=true, notes='', sortOrder=0)
      const r1 = await app.request('/api/payment-accounts', {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({
          accountType: 'bank',
          providerName: '  BCA  ',
          accountNumber: ' 123-456-7890 ',
          accountHolder: '  Budi Santoso  ',
        }),
      });
      expect(r1.status).toBe(201);
      const { account: a1 } = (await r1.json()) as { account: PaymentAccountDto };
      expect(a1.accountType).toBe('bank');
      expect(a1.providerName).toBe('BCA');
      expect(a1.accountNumber).toBe('123-456-7890');
      expect(a1.accountHolder).toBe('Budi Santoso');
      expect(a1.notes).toBe('');
      expect(a1.isDefault).toBe(true);
      expect(a1.sortOrder).toBe(0);

      // Create e-wallet account with explicit fields (sortOrder auto-increments to 1)
      const r2 = await app.request('/api/payment-accounts', {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({
          accountType: 'ewallet',
          providerName: 'GoPay',
          accountNumber: '+62 812-3456-7890 (VA.1)',
          accountHolder: 'Sari Dewi',
          notes: 'Include player name',
          isDefault: false,
        }),
      });
      expect(r2.status).toBe(201);
      const { account: a2 } = (await r2.json()) as { account: PaymentAccountDto };
      expect(a2.sortOrder).toBe(1);
      expect(a2.isDefault).toBe(false);
      expect(a2.notes).toBe('Include player name');

      // PATCH updates fields and updatedAt
      const patchRes = await app.request(`/api/payment-accounts/${a2.id}`, {
        method: 'PATCH',
        headers: authHeaders,
        body: JSON.stringify({
          providerName: 'OVO',
          sortOrder: 0,
          isDefault: true,
        }),
      });
      expect(patchRes.status).toBe(200);
      const { account: a2Updated } = (await patchRes.json()) as { account: PaymentAccountDto };
      expect(a2Updated.providerName).toBe('OVO');
      expect(a2Updated.sortOrder).toBe(0);
      expect(a2Updated.isDefault).toBe(true);
      expect(a2Updated.updatedAt).not.toBe(a2.updatedAt);

      // GET lists ordered by sort_order ASC, created_at ASC (a1 and a2 both sortOrder=0, a1 created earlier)
      const listRes = await app.request('/api/payment-accounts', { headers: { cookie } });
      expect(listRes.status).toBe(200);
      const { accounts } = (await listRes.json()) as { accounts: PaymentAccountDto[] };
      expect(accounts.map((a) => a.id)).toEqual([a1.id, a2.id]);

      // 404 on unknown ID for PATCH and DELETE
      const patch404 = await app.request('/api/payment-accounts/does-not-exist', {
        method: 'PATCH',
        headers: authHeaders,
        body: JSON.stringify({ providerName: 'BNI' }),
      });
      expect(patch404.status).toBe(404);
      expect((await patch404.json()).error.code).toBe('NOT_FOUND');

      const del404 = await app.request('/api/payment-accounts/does-not-exist', {
        method: 'DELETE',
        headers: { cookie },
      });
      expect(del404.status).toBe(404);
      expect((await del404.json()).error.code).toBe('NOT_FOUND');

      // Validation rejections: control chars (\r, \n, \t, \0), invalid accountNumber charset, invalid accountType, lengths
      const invalidPayloads = [
        {
          accountType: 'crypto',
          providerName: 'BCA',
          accountNumber: '12345',
          accountHolder: 'Budi',
        },
        {
          accountType: 'bank',
          providerName: 'BCA\nFake Line',
          accountNumber: '12345',
          accountHolder: 'Budi',
        },
        {
          accountType: 'bank',
          providerName: 'BCA\r',
          accountNumber: '12345',
          accountHolder: 'Budi',
        },
        {
          accountType: 'bank',
          providerName: 'BCA',
          accountNumber: '12345\n67890',
          accountHolder: 'Budi',
        },
        {
          accountType: 'bank',
          providerName: 'BCA',
          accountNumber: '12345@evil!',
          accountHolder: 'Budi',
        },
        {
          accountType: 'bank',
          providerName: 'BCA',
          accountNumber: '12345',
          accountHolder: 'Budi\r\nInjected',
        },
        {
          accountType: 'bank',
          providerName: 'BCA',
          accountNumber: '12345',
          accountHolder: 'Budi',
          notes: 'Line1\nLine2',
        },
        {
          accountType: 'bank',
          providerName: 'BCA',
          accountNumber: '12345',
          accountHolder: 'Budi',
          notes: 'Null\x00Byte',
        },
        {
          accountType: 'bank',
          providerName: '   ',
          accountNumber: '12345',
          accountHolder: 'Budi',
        },
        {
          accountType: 'bank',
          providerName: 'A'.repeat(41),
          accountNumber: '12345',
          accountHolder: 'Budi',
        },
        {
          accountType: 'bank',
          providerName: 'BCA',
          accountNumber: '1'.repeat(41),
          accountHolder: 'Budi',
        },
        {
          accountType: 'bank',
          providerName: 'BCA',
          accountNumber: '12345',
          accountHolder: 'H'.repeat(81),
        },
        {
          accountType: 'bank',
          providerName: 'BCA',
          accountNumber: '12345',
          accountHolder: 'Budi',
          notes: 'N'.repeat(121),
        },
        {
          accountType: 'bank',
          providerName: 'BCA',
          accountNumber: '12345',
          accountHolder: 'Budi',
          sortOrder: -1,
        },
      ];

      for (const payload of invalidPayloads) {
        const res = await app.request('/api/payment-accounts', {
          method: 'POST',
          headers: authHeaders,
          body: JSON.stringify(payload),
        });
        expect(res.status, JSON.stringify(payload)).toBe(400);
        expect((await res.json()).error.code).toBe('VALIDATION_ERROR');
      }

      // Empty PATCH body rejected
      const emptyPatch = await app.request(`/api/payment-accounts/${a1.id}`, {
        method: 'PATCH',
        headers: authHeaders,
        body: JSON.stringify({}),
      });
      expect(emptyPatch.status).toBe(400);
      expect((await emptyPatch.json()).error.code).toBe('VALIDATION_ERROR');

      // Fill up to 20 accounts total (currently 2 exist -> create 18 more)
      for (let i = 3; i <= 20; i += 1) {
        const res = await app.request('/api/payment-accounts', {
          method: 'POST',
          headers: authHeaders,
          body: JSON.stringify({
            accountType: i % 2 === 0 ? 'ewallet' : 'bank',
            providerName: `Provider ${i}`,
            accountNumber: `1000-0000-${String(i).padStart(2, '0')}`,
            accountHolder: `Holder ${i}`,
          }),
        });
        expect(res.status).toBe(201);
      }

      // 21st account must fail with 400 VALIDATION_ERROR
      const twentyFirst = await app.request('/api/payment-accounts', {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({
          accountType: 'bank',
          providerName: 'Overflow Bank',
          accountNumber: '99999999',
          accountHolder: 'Overflow Holder',
        }),
      });
      expect(twentyFirst.status).toBe(400);
      expect((await twentyFirst.json()).error.code).toBe('VALIDATION_ERROR');

      // Deleting one frees a slot
      const delOne = await app.request(`/api/payment-accounts/${a1.id}`, {
        method: 'DELETE',
        headers: { cookie },
      });
      expect(delOne.status).toBe(204);

      const replacement = await app.request('/api/payment-accounts', {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({
          accountType: 'bank',
          providerName: 'BNI',
          accountNumber: '55555555',
          accountHolder: 'Replacement Holder',
        }),
      });
      expect(replacement.status).toBe(201);
    });
  });

  describe('Per-session selection, default fallback, explicit 0-account override & cascades', () => {
    it('resolves defaults on uncustomized sessions, persists custom order & explicit [], validates IDs, and cascades on delete', async () => {
      const { app, db } = await setupTestApp();
      openDbs.push(db);
      const cookie = await unlockHost(app);
      const authHeaders = { 'content-type': 'application/json', cookie };

      const snapshot = await createSampleSession(app, cookie);
      const sessionId = snapshot.session.id;

      // 404 for unknown session on GET & PUT
      const unknownGet = await app.request('/api/sessions/no-such-session/expense/payment-accounts', {
        headers: { cookie },
      });
      expect(unknownGet.status).toBe(404);
      const unknownPut = await app.request('/api/sessions/no-such-session/expense/payment-accounts', {
        method: 'PUT',
        headers: authHeaders,
        body: JSON.stringify({ accountIds: [] }),
      });
      expect(unknownPut.status).toBe(404);

      // Create 3 accounts: A (default, sort 10), B (non-default, sort 5), C (default, sort 2)
      const createAcc = async (body: Record<string, unknown>) => {
        const res = await app.request('/api/payment-accounts', {
          method: 'POST',
          headers: authHeaders,
          body: JSON.stringify(body),
        });
        expect(res.status).toBe(201);
        return ((await res.json()) as { account: PaymentAccountDto }).account;
      };

      const accA = await createAcc({
        accountType: 'bank',
        providerName: 'Mandiri',
        accountNumber: '111111',
        accountHolder: 'Host A',
        isDefault: true,
        sortOrder: 10,
      });
      const accB = await createAcc({
        accountType: 'ewallet',
        providerName: 'GoPay',
        accountNumber: '0812000001',
        accountHolder: 'Host B',
        isDefault: false,
        sortOrder: 5,
      });
      const accC = await createAcc({
        accountType: 'bank',
        providerName: 'BCA',
        accountNumber: '222222',
        accountHolder: 'Host C',
        isDefault: true,
        sortOrder: 2,
      });

      // Uncustomized session: usesDefaultFallback=true, auto-selects default accounts in sort_order ASC (C then A)
      const defRes = await app.request(`/api/sessions/${sessionId}/expense/payment-accounts`, {
        headers: { cookie },
      });
      expect(defRes.status).toBe(200);
      const defJson = (await defRes.json()) as SessionPaymentAccountsResponse;
      expect(defJson.sessionId).toBe(sessionId);
      expect(defJson.usesDefaultFallback).toBe(true);
      expect(defJson.selectedAccountIds).toEqual([accC.id, accA.id]);
      expect(defJson.selectedAccounts.map((a) => a.id)).toEqual([accC.id, accA.id]);
      expect(defJson.allAccounts.map((a) => a.id)).toEqual([accC.id, accB.id, accA.id]);

      // PUT with unknown account ID returns 400 VALIDATION_ERROR and keeps session uncustomized
      const badPut = await app.request(`/api/sessions/${sessionId}/expense/payment-accounts`, {
        method: 'PUT',
        headers: authHeaders,
        body: JSON.stringify({ accountIds: [accB.id, 'non-existent-id'] }),
      });
      expect(badPut.status).toBe(400);
      expect((await badPut.json()).error.code).toBe('VALIDATION_ERROR');

      const stillDefault = (await (
        await app.request(`/api/sessions/${sessionId}/expense/payment-accounts`, {
          headers: { cookie },
        })
      ).json()) as SessionPaymentAccountsResponse;
      expect(stillDefault.usesDefaultFallback).toBe(true);

      // PUT with subset + duplicates deduplicates while preserving custom order [accA, accB]
      const customPut = await app.request(`/api/sessions/${sessionId}/expense/payment-accounts`, {
        method: 'PUT',
        headers: authHeaders,
        body: JSON.stringify({ accountIds: [accA.id, accB.id, accA.id] }),
      });
      expect(customPut.status).toBe(200);
      const customJson = (await customPut.json()) as SessionPaymentAccountsResponse;
      expect(customJson.usesDefaultFallback).toBe(false);
      expect(customJson.selectedAccountIds).toEqual([accA.id, accB.id]);
      expect(customJson.selectedAccounts.map((a) => a.id)).toEqual([accA.id, accB.id]);

      // DELETE accA -> cascades out of session_payment_accounts, leaving [accB] with usesDefaultFallback=false
      const delA = await app.request(`/api/payment-accounts/${accA.id}`, {
        method: 'DELETE',
        headers: { cookie },
      });
      expect(delA.status).toBe(204);

      const afterCascade = (await (
        await app.request(`/api/sessions/${sessionId}/expense/payment-accounts`, {
          headers: { cookie },
        })
      ).json()) as SessionPaymentAccountsResponse;
      expect(afterCascade.usesDefaultFallback).toBe(false);
      expect(afterCascade.selectedAccountIds).toEqual([accB.id]);
      expect(afterCascade.allAccounts.map((a) => a.id)).toEqual([accC.id, accB.id]);

      // PUT with { accountIds: [] } explicitly persists 0 accounts (usesDefaultFallback: false, selectedAccounts: [])
      const zeroPut = await app.request(`/api/sessions/${sessionId}/expense/payment-accounts`, {
        method: 'PUT',
        headers: authHeaders,
        body: JSON.stringify({ accountIds: [] }),
      });
      expect(zeroPut.status).toBe(200);
      const zeroJson = (await zeroPut.json()) as SessionPaymentAccountsResponse;
      expect(zeroJson.usesDefaultFallback).toBe(false);
      expect(zeroJson.selectedAccountIds).toEqual([]);
      expect(zeroJson.selectedAccounts).toEqual([]);

      // Subsequent GET confirms explicit 0 accounts (does NOT fall back to default accC)
      const zeroGet = (await (
        await app.request(`/api/sessions/${sessionId}/expense/payment-accounts`, {
          headers: { cookie },
        })
      ).json()) as SessionPaymentAccountsResponse;
      expect(zeroGet.usesDefaultFallback).toBe(false);
      expect(zeroGet.selectedAccountIds).toEqual([]);
      expect(zeroGet.selectedAccounts).toEqual([]);
    });
  });

  describe('Backup v1 export, atomic restore, legacy compatibility & validation', () => {
    it('exports/imports payment accounts and flags atomically, handles legacy v1 backups, and rejects invalid payloads without mutating DB', async () => {
      const { app, db } = await setupTestApp();
      openDbs.push(db);
      const cookie = await unlockHost(app);
      const authHeaders = { 'content-type': 'application/json', cookie };

      const sDefault = await createSampleSession(app, cookie, 'Session Default');
      const sCustom = await createSampleSession(app, cookie, 'Session Custom');
      const sEmpty = await createSampleSession(app, cookie, 'Session Explicit Zero');

      const acc1Res = await app.request('/api/payment-accounts', {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({
          accountType: 'bank',
          providerName: 'BCA',
          accountNumber: '111-222-333',
          accountHolder: 'Budi',
          isDefault: true,
        }),
      });
      const { account: acc1 } = (await acc1Res.json()) as { account: PaymentAccountDto };

      const acc2Res = await app.request('/api/payment-accounts', {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({
          accountType: 'ewallet',
          providerName: 'DANA',
          accountNumber: '0812-9999-0000',
          accountHolder: 'Sari',
          isDefault: false,
        }),
      });
      const { account: acc2 } = (await acc2Res.json()) as { account: PaymentAccountDto };

      // Customize sCustom -> [acc2, acc1]; customize sEmpty -> []
      await app.request(`/api/sessions/${sCustom.session.id}/expense/payment-accounts`, {
        method: 'PUT',
        headers: authHeaders,
        body: JSON.stringify({ accountIds: [acc2.id, acc1.id] }),
      });
      await app.request(`/api/sessions/${sEmpty.session.id}/expense/payment-accounts`, {
        method: 'PUT',
        headers: authHeaders,
        body: JSON.stringify({ accountIds: [] }),
      });

      // Export backup
      const exportRes = await app.request('/api/backup/export', { headers: { cookie } });
      expect(exportRes.status).toBe(200);
      expect(exportRes.headers.get('cache-control')).toBe('no-store');
      const exported = (await exportRes.json()) as BackupEnvelopeV1;

      expect(exported.data.paymentAccounts).toHaveLength(2);
      expect(exported.data.sessionPaymentAccounts).toHaveLength(2);
      expect(
        exported.data.sessions.find((s) => s.id === sDefault.session.id)?.payment_accounts_customized,
      ).toBe(0);
      expect(
        exported.data.sessions.find((s) => s.id === sCustom.session.id)?.payment_accounts_customized,
      ).toBe(1);
      expect(
        exported.data.sessions.find((s) => s.id === sEmpty.session.id)?.payment_accounts_customized,
      ).toBe(1);

      // Reject invalid FK (unknown payment_account_id) -> 400 BACKUP_INVALID, DB intact
      const badAccFk = structuredClone(exported);
      badAccFk.data.sessionPaymentAccounts![0].payment_account_id = 'ghost-account';
      const badAccFkRes = await app.request('/api/backup/import', {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify(badAccFk),
      });
      expect(badAccFkRes.status).toBe(400);
      expect((await badAccFkRes.json()).error.code).toBe('BACKUP_INVALID');

      // Reject invalid FK (unknown session_id) -> 400 BACKUP_INVALID
      const badSessFk = structuredClone(exported);
      badSessFk.data.sessionPaymentAccounts![0].session_id = 'ghost-session';
      const badSessFkRes = await app.request('/api/backup/import', {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify(badSessFk),
      });
      expect(badSessFkRes.status).toBe(400);
      expect((await badSessFkRes.json()).error.code).toBe('BACKUP_INVALID');

      // Reject > 20 payment accounts in backup -> 400 BACKUP_INVALID
      const overCap = structuredClone(exported);
      overCap.data.paymentAccounts = Array.from({ length: 21 }, (_, idx) => ({
        id: `pa-cap-${idx}`,
        account_type: 'bank' as const,
        provider_name: `Bank ${idx}`,
        account_number: `1000${idx}`,
        account_holder: `Holder ${idx}`,
        notes: '',
        is_default: 1 as const,
        sort_order: idx,
        created_at: '2026-12-15T10:00:00.000Z',
        updated_at: '2026-12-15T10:00:00.000Z',
      }));
      overCap.data.sessionPaymentAccounts = [];
      const overCapRes = await app.request('/api/backup/import', {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify(overCap),
      });
      expect(overCapRes.status).toBe(400);
      expect((await overCapRes.json()).error.code).toBe('BACKUP_INVALID');

      // Reject control characters / invalid charset in backup paymentAccounts -> 400 BACKUP_INVALID
      const badControl = structuredClone(exported);
      badControl.data.paymentAccounts![0].provider_name = 'BCA\nInjected';
      const badControlRes = await app.request('/api/backup/import', {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify(badControl),
      });
      expect(badControlRes.status).toBe(400);
      expect((await badControlRes.json()).error.code).toBe('BACKUP_INVALID');

      // Verify original DB was NOT mutated by any invalid import attempt
      const checkOrigAccounts = (await (
        await app.request('/api/payment-accounts', { headers: { cookie } })
      ).json()) as { accounts: PaymentAccountDto[] };
      expect(checkOrigAccounts.accounts.map((a) => a.id)).toEqual([acc1.id, acc2.id]);

      // Round-trip atomic import into fresh DB
      const fresh1 = await setupTestApp();
      openDbs.push(fresh1.db);
      const cookie1 = await unlockHost(fresh1.app);
      const importRes1 = await fresh1.app.request('/api/backup/import', {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie: cookie1 },
        body: JSON.stringify(exported),
      });
      expect(importRes1.status).toBe(200);
      const importJson1 = await importRes1.json();
      expect(importJson1.ok).toBe(true);
      expect(importJson1.counts.paymentAccounts).toBe(2);
      expect(importJson1.counts.sessionPaymentAccounts).toBe(2);

      // Verify restored selections on all 3 sessions
      const restoredDefault = (await (
        await fresh1.app.request(`/api/sessions/${sDefault.session.id}/expense/payment-accounts`, {
          headers: { cookie: cookie1 },
        })
      ).json()) as SessionPaymentAccountsResponse;
      expect(restoredDefault.usesDefaultFallback).toBe(true);
      expect(restoredDefault.selectedAccountIds).toEqual([acc1.id]);

      const restoredCustom = (await (
        await fresh1.app.request(`/api/sessions/${sCustom.session.id}/expense/payment-accounts`, {
          headers: { cookie: cookie1 },
        })
      ).json()) as SessionPaymentAccountsResponse;
      expect(restoredCustom.usesDefaultFallback).toBe(false);
      expect(restoredCustom.selectedAccountIds).toEqual([acc2.id, acc1.id]);

      const restoredEmpty = (await (
        await fresh1.app.request(`/api/sessions/${sEmpty.session.id}/expense/payment-accounts`, {
          headers: { cookie: cookie1 },
        })
      ).json()) as SessionPaymentAccountsResponse;
      expect(restoredEmpty.usesDefaultFallback).toBe(false);
      expect(restoredEmpty.selectedAccountIds).toEqual([]);

      // Re-export matches original exported data exactly
      const reExported = (await (
        await fresh1.app.request('/api/backup/export', { headers: { cookie: cookie1 } })
      ).json()) as BackupEnvelopeV1;
      expect(reExported.data).toEqual(exported.data);

      // Legacy v1 backup (omitting payment_accounts_customized, paymentAccounts, sessionPaymentAccounts)
      const legacyBackup = structuredClone(exported) as unknown as {
        schemaVersion: 1;
        exportedAt: string;
        app: 'badminton-random-match';
        data: Record<string, unknown> & { sessions: Array<Record<string, unknown>> };
      };
      for (const s of legacyBackup.data.sessions) {
        delete s.payment_accounts_customized;
      }
      delete legacyBackup.data.paymentAccounts;
      delete legacyBackup.data.sessionPaymentAccounts;

      const fresh2 = await setupTestApp();
      openDbs.push(fresh2.db);
      const cookie2 = await unlockHost(fresh2.app);
      const legacyRes = await fresh2.app.request('/api/backup/import', {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie: cookie2 },
        body: JSON.stringify(legacyBackup),
      });
      expect(legacyRes.status).toBe(200);
      const legacyJson = await legacyRes.json();
      expect(legacyJson.counts.paymentAccounts).toBe(0);
      expect(legacyJson.counts.sessionPaymentAccounts).toBe(0);

      const legacySel = (await (
        await fresh2.app.request(`/api/sessions/${sCustom.session.id}/expense/payment-accounts`, {
          headers: { cookie: cookie2 },
        })
      ).json()) as SessionPaymentAccountsResponse;
      expect(legacySel.usesDefaultFallback).toBe(true);
      expect(legacySel.selectedAccounts).toEqual([]);
      expect(legacySel.allAccounts).toEqual([]);
    });
  });
});
