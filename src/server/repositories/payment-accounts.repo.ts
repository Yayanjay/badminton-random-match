import {
  AppError,
  type CreatePaymentAccountInput,
  type PaymentAccountDto,
  type PaymentAccountType,
  type SessionPaymentAccountsResponse,
  type UpdatePaymentAccountInput,
} from '../../shared/types.js';
import { MAX_PAYMENT_ACCOUNTS } from '../../shared/validation.js';
import { buildPlaceholders, type DbAdapter, type SqlStatement } from '../db/adapter.js';

interface PaymentAccountRow {
  id: string;
  account_type: PaymentAccountType;
  provider_name: string;
  account_number: string;
  account_holder: string;
  notes: string;
  is_default: number;
  sort_order: number;
  created_at: string;
  updated_at: string;
}

function mapPaymentAccount(row: PaymentAccountRow): PaymentAccountDto {
  return {
    id: row.id,
    accountType: row.account_type,
    providerName: row.provider_name,
    accountNumber: row.account_number,
    accountHolder: row.account_holder,
    notes: row.notes,
    isDefault: Number(row.is_default) === 1,
    sortOrder: Number(row.sort_order),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export class PaymentAccountsRepository {
  constructor(private readonly db: DbAdapter) {}

  async listAll(): Promise<PaymentAccountDto[]> {
    const rows = await this.db.query<PaymentAccountRow>(
      `SELECT id, account_type, provider_name, account_number, account_holder,
              notes, is_default, sort_order, created_at, updated_at
       FROM payment_accounts
       ORDER BY sort_order ASC, created_at ASC`,
    );
    return rows.map(mapPaymentAccount);
  }

  async getById(id: string): Promise<PaymentAccountDto | null> {
    const row = await this.db.queryOne<PaymentAccountRow>(
      `SELECT id, account_type, provider_name, account_number, account_holder,
              notes, is_default, sort_order, created_at, updated_at
       FROM payment_accounts
       WHERE id = ?`,
      [id],
    );
    return row ? mapPaymentAccount(row) : null;
  }

  async create(input: CreatePaymentAccountInput, nowIso: string): Promise<PaymentAccountDto> {
    const stats = await this.db.queryOne<{ cnt: number; max_sort: number | null }>(
      'SELECT COUNT(*) AS cnt, MAX(sort_order) AS max_sort FROM payment_accounts',
    );
    const currentCount = Number(stats?.cnt ?? 0);
    if (currentCount >= MAX_PAYMENT_ACCOUNTS) {
      throw new AppError(
        400,
        'VALIDATION_ERROR',
        `Maximum of ${MAX_PAYMENT_ACCOUNTS} saved payment accounts reached.`,
        { max: MAX_PAYMENT_ACCOUNTS },
      );
    }

    const sortOrder =
      input.sortOrder !== undefined
        ? input.sortOrder
        : stats?.max_sort !== null && stats?.max_sort !== undefined
          ? Number(stats.max_sort) + 1
          : 0;
    const isDefault = input.isDefault === false ? false : true;
    const notes = input.notes ?? '';
    const id = crypto.randomUUID();

    await this.db.execute(
      `INSERT INTO payment_accounts (
         id, account_type, provider_name, account_number, account_holder,
         notes, is_default, sort_order, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        id,
        input.accountType,
        input.providerName,
        input.accountNumber,
        input.accountHolder,
        notes,
        isDefault ? 1 : 0,
        sortOrder,
        nowIso,
        nowIso,
      ],
    );

    return {
      id,
      accountType: input.accountType,
      providerName: input.providerName,
      accountNumber: input.accountNumber,
      accountHolder: input.accountHolder,
      notes,
      isDefault,
      sortOrder,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
  }

  async update(
    id: string,
    input: UpdatePaymentAccountInput,
    nowIso: string,
  ): Promise<PaymentAccountDto | null> {
    const existing = await this.getById(id);
    if (!existing) {
      return null;
    }

    const nextAccountType = input.accountType ?? existing.accountType;
    const nextProviderName = input.providerName ?? existing.providerName;
    const nextAccountNumber = input.accountNumber ?? existing.accountNumber;
    const nextAccountHolder = input.accountHolder ?? existing.accountHolder;
    const nextNotes = input.notes ?? existing.notes;
    const nextIsDefault = input.isDefault ?? existing.isDefault;
    const nextSortOrder = input.sortOrder ?? existing.sortOrder;

    await this.db.execute(
      `UPDATE payment_accounts
       SET account_type = ?, provider_name = ?, account_number = ?, account_holder = ?,
           notes = ?, is_default = ?, sort_order = ?, updated_at = ?
       WHERE id = ?`,
      [
        nextAccountType,
        nextProviderName,
        nextAccountNumber,
        nextAccountHolder,
        nextNotes,
        nextIsDefault ? 1 : 0,
        nextSortOrder,
        nowIso,
        id,
      ],
    );

    return {
      id,
      accountType: nextAccountType,
      providerName: nextProviderName,
      accountNumber: nextAccountNumber,
      accountHolder: nextAccountHolder,
      notes: nextNotes,
      isDefault: nextIsDefault,
      sortOrder: nextSortOrder,
      createdAt: existing.createdAt,
      updatedAt: nowIso,
    };
  }

  async delete(id: string): Promise<boolean> {
    const res = await this.db.execute('DELETE FROM payment_accounts WHERE id = ?', [id]);
    return res.changes > 0;
  }

  async getSessionSelection(sessionId: string): Promise<SessionPaymentAccountsResponse | null> {
    const sessionRow = await this.db.queryOne<{
      id: string;
      payment_accounts_customized: number;
    }>('SELECT id, payment_accounts_customized FROM sessions WHERE id = ?', [sessionId]);

    if (!sessionRow) {
      return null;
    }

    const allAccounts = await this.listAll();
    const isCustomized = Number(sessionRow.payment_accounts_customized) === 1;

    if (!isCustomized) {
      const defaultRows = await this.db.query<PaymentAccountRow>(
        `SELECT id, account_type, provider_name, account_number, account_holder,
                notes, is_default, sort_order, created_at, updated_at
         FROM payment_accounts
         WHERE is_default = 1
         ORDER BY sort_order ASC, created_at ASC`,
      );
      const selectedAccounts = defaultRows.map(mapPaymentAccount);
      return {
        sessionId,
        usesDefaultFallback: true,
        selectedAccountIds: selectedAccounts.map((a) => a.id),
        selectedAccounts,
        allAccounts,
      };
    }

    const selectedRows = await this.db.query<PaymentAccountRow>(
      `SELECT pa.id, pa.account_type, pa.provider_name, pa.account_number, pa.account_holder,
              pa.notes, pa.is_default, pa.sort_order, pa.created_at, pa.updated_at
       FROM session_payment_accounts spa
       JOIN payment_accounts pa ON pa.id = spa.payment_account_id
       WHERE spa.session_id = ?
       ORDER BY spa.sort_order ASC, pa.created_at ASC`,
      [sessionId],
    );
    const selectedAccounts = selectedRows.map(mapPaymentAccount);

    return {
      sessionId,
      usesDefaultFallback: false,
      selectedAccountIds: selectedAccounts.map((a) => a.id),
      selectedAccounts,
      allAccounts,
    };
  }

  async setSessionSelection(
    sessionId: string,
    accountIds: string[],
    nowIso: string,
  ): Promise<SessionPaymentAccountsResponse | null> {
    const sessionRow = await this.db.queryOne<{ id: string }>(
      'SELECT id FROM sessions WHERE id = ?',
      [sessionId],
    );
    if (!sessionRow) {
      return null;
    }

    if (accountIds.length > 0) {
      const placeholders = buildPlaceholders(accountIds.length);
      const existingRows = await this.db.query<{ id: string }>(
        `SELECT id FROM payment_accounts WHERE id IN (${placeholders})`,
        accountIds,
      );
      const existingSet = new Set(existingRows.map((r) => r.id));
      const missingIds = accountIds.filter((id) => !existingSet.has(id));
      if (missingIds.length > 0) {
        throw new AppError(
          400,
          'VALIDATION_ERROR',
          'One or more specified payment account IDs do not exist.',
          { field: 'accountIds', missingIds },
        );
      }
    }

    const statements: SqlStatement[] = [
      {
        sql: 'DELETE FROM session_payment_accounts WHERE session_id = ?',
        params: [sessionId],
      },
      ...accountIds.map((accountId, index) => ({
        sql: `INSERT INTO session_payment_accounts (
                session_id, payment_account_id, sort_order, created_at
              ) VALUES (?, ?, ?, ?)`,
        params: [sessionId, accountId, index, nowIso],
      })),
      {
        sql: 'UPDATE sessions SET payment_accounts_customized = 1, updated_at = ? WHERE id = ?',
        params: [nowIso, sessionId],
      },
    ];

    await this.db.batch(statements);
    return this.getSessionSelection(sessionId);
  }
}
