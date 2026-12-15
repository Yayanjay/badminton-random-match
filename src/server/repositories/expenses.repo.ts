import {
  AppError,
  type ExpenseParticipantDto,
  type SessionExpenseDto,
  type SessionExpenseResponse,
  type SessionPlayerStatus,
  type ShuttlecockMode,
  type UpdateExpenseParticipantInput,
  type UpsertExpenseInput,
} from '../../shared/types.js';
import { calculateExpenseSummary } from '../../shared/validation.js';
import type { DbAdapter, SqlStatement } from '../db/adapter.js';

interface ExpenseRow {
  id: string;
  session_id: string;
  currency: string;
  court_fee: number;
  shuttlecock_mode: ShuttlecockMode;
  shuttlecock_qty: number;
  shuttlecock_unit_price: number;
  extra_fee: number;
  notes: string;
  updated_at: string;
}

interface ParticipantJoinRow {
  sp_id: string;
  display_name: string;
  sp_status: SessionPlayerStatus;
  expense_id: string | null;
  is_exempt: number | null;
  is_paid: number | null;
  ep_updated_at: string | null;
}

function mapExpense(row: ExpenseRow): SessionExpenseDto {
  return {
    id: row.id,
    sessionId: row.session_id,
    currency: row.currency,
    courtFee: Number(row.court_fee),
    shuttlecockMode: row.shuttlecock_mode,
    shuttlecockQty: Number(row.shuttlecock_qty),
    shuttlecockUnitPrice: Number(row.shuttlecock_unit_price),
    extraFee: Number(row.extra_fee),
    notes: row.notes,
    updatedAt: row.updated_at,
  };
}

export class ExpensesRepository {
  constructor(private readonly db: DbAdapter) {}

  async getSessionExpense(sessionId: string): Promise<SessionExpenseResponse> {
    const sessionRow = await this.db.queryOne<{
      id: string;
      default_currency: string | null;
    }>(
      `SELECT s.id, c.default_currency
       FROM sessions s
       LEFT JOIN clubs c ON c.id = s.club_id
       WHERE s.id = ?`,
      [sessionId],
    );
    if (!sessionRow) {
      throw new AppError(404, 'NOT_FOUND', 'Session not found.');
    }

    const expenseRow = await this.db.queryOne<ExpenseRow>(
      `SELECT id, session_id, currency, court_fee, shuttlecock_mode,
              shuttlecock_qty, shuttlecock_unit_price, extra_fee, notes, updated_at
       FROM session_expenses
       WHERE session_id = ?`,
      [sessionId],
    );

    const participantRows = await this.db.query<ParticipantJoinRow>(
      `SELECT
        sp.id AS sp_id,
        sp.display_name AS display_name,
        sp.status AS sp_status,
        ep.expense_id AS expense_id,
        ep.is_exempt AS is_exempt,
        ep.is_paid AS is_paid,
        ep.updated_at AS ep_updated_at
      FROM session_players sp
      LEFT JOIN expense_participants ep
        ON ep.session_player_id = sp.id
        AND ep.expense_id = ?
      WHERE sp.session_id = ?
      ORDER BY sp.created_at ASC, sp.display_name ASC`,
      [expenseRow?.id ?? '', sessionId],
    );

    const expense = expenseRow ? mapExpense(expenseRow) : null;
    const defaultCurrency = sessionRow.default_currency ?? 'IDR';

    const summary = calculateExpenseSummary(
      expense
        ? {
            currency: expense.currency,
            courtFee: expense.courtFee,
            shuttlecockQty: expense.shuttlecockQty,
            shuttlecockUnitPrice: expense.shuttlecockUnitPrice,
            extraFee: expense.extraFee,
          }
        : {
            currency: defaultCurrency,
            courtFee: 0,
            shuttlecockQty: 0,
            shuttlecockUnitPrice: 0,
            extraFee: 0,
          },
      participantRows.map((p) => ({
        isExempt: Number(p.is_exempt ?? 0) === 1,
        isPaid: Number(p.is_paid ?? 0) === 1,
      })),
    );

    const participants: ExpenseParticipantDto[] = participantRows.map((p) => {
      const isExempt = Number(p.is_exempt ?? 0) === 1;
      const isPaid = !isExempt && Number(p.is_paid ?? 0) === 1;
      return {
        expenseId: expense?.id ?? null,
        sessionPlayerId: p.sp_id,
        displayName: p.display_name,
        status: p.sp_status,
        isExempt,
        isPaid,
        shareAmount: isExempt ? 0 : summary.perPlayerShare,
        updatedAt: p.ep_updated_at,
      };
    });

    return {
      exists: expense !== null,
      expense,
      participants,
      summary,
    };
  }

  async upsertSessionExpense(
    sessionId: string,
    input: UpsertExpenseInput,
    now: string,
  ): Promise<SessionExpenseResponse> {
    const session = await this.db.queryOne<{ id: string }>(
      'SELECT id FROM sessions WHERE id = ?',
      [sessionId],
    );
    if (!session) {
      throw new AppError(404, 'NOT_FOUND', 'Session not found.');
    }

    const existing = await this.db.queryOne<{ id: string }>(
      'SELECT id FROM session_expenses WHERE session_id = ?',
      [sessionId],
    );

    const spRows = await this.db.query<{ id: string }>(
      'SELECT id FROM session_players WHERE session_id = ?',
      [sessionId],
    );

    const expenseId = existing?.id ?? crypto.randomUUID();
    const statements: SqlStatement[] = [];

    if (existing) {
      statements.push({
        sql: `UPDATE session_expenses
              SET currency = ?, court_fee = ?, shuttlecock_mode = ?,
                  shuttlecock_qty = ?, shuttlecock_unit_price = ?,
                  extra_fee = ?, notes = ?, updated_at = ?
              WHERE id = ?`,
        params: [
          input.currency,
          input.courtFee,
          input.shuttlecockMode,
          input.shuttlecockQty,
          input.shuttlecockUnitPrice,
          input.extraFee,
          input.notes,
          now,
          expenseId,
        ],
      });
    } else {
      statements.push({
        sql: `INSERT INTO session_expenses (
                id, session_id, currency, court_fee, shuttlecock_mode,
                shuttlecock_qty, shuttlecock_unit_price, extra_fee, notes, updated_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        params: [
          expenseId,
          sessionId,
          input.currency,
          input.courtFee,
          input.shuttlecockMode,
          input.shuttlecockQty,
          input.shuttlecockUnitPrice,
          input.extraFee,
          input.notes,
          now,
        ],
      });
    }

    for (const sp of spRows) {
      statements.push({
        sql: `INSERT OR IGNORE INTO expense_participants (
                expense_id, session_player_id, is_exempt, is_paid, updated_at
              ) VALUES (?, ?, 0, 0, ?)`,
        params: [expenseId, sp.id, now],
      });
    }

    statements.push({
      sql: 'UPDATE sessions SET updated_at = ? WHERE id = ?',
      params: [now, sessionId],
    });

    await this.db.batch(statements);
    return this.getSessionExpense(sessionId);
  }

  async updateExpenseParticipant(
    sessionId: string,
    spId: string,
    input: UpdateExpenseParticipantInput,
    now: string,
  ): Promise<SessionExpenseResponse> {
    const expenseRow = await this.db.queryOne<{ id: string }>(
      'SELECT id FROM session_expenses WHERE session_id = ?',
      [sessionId],
    );
    if (!expenseRow) {
      throw new AppError(404, 'NOT_FOUND', 'Session expense not found.');
    }

    const spRow = await this.db.queryOne<{ id: string }>(
      'SELECT id FROM session_players WHERE id = ? AND session_id = ?',
      [spId, sessionId],
    );
    if (!spRow) {
      throw new AppError(404, 'NOT_FOUND', 'Session player not found.');
    }

    const existing = await this.db.queryOne<{ is_exempt: number; is_paid: number }>(
      `SELECT is_exempt, is_paid
       FROM expense_participants
       WHERE expense_id = ? AND session_player_id = ?`,
      [expenseRow.id, spId],
    );

    const curExempt = existing ? Number(existing.is_exempt) === 1 : false;
    const curPaid = existing ? Number(existing.is_paid) === 1 : false;

    const nextExempt = input.isExempt !== undefined ? input.isExempt : curExempt;
    let nextPaid = input.isPaid !== undefined ? input.isPaid : curPaid;
    if (nextExempt) {
      nextPaid = false;
    }

    const statements: SqlStatement[] = [
      existing
        ? {
            sql: `UPDATE expense_participants
                  SET is_exempt = ?, is_paid = ?, updated_at = ?
                  WHERE expense_id = ? AND session_player_id = ?`,
            params: [nextExempt ? 1 : 0, nextPaid ? 1 : 0, now, expenseRow.id, spId],
          }
        : {
            sql: `INSERT INTO expense_participants (
                    expense_id, session_player_id, is_exempt, is_paid, updated_at
                  ) VALUES (?, ?, ?, ?, ?)`,
            params: [expenseRow.id, spId, nextExempt ? 1 : 0, nextPaid ? 1 : 0, now],
          },
      {
        sql: 'UPDATE sessions SET updated_at = ? WHERE id = ?',
        params: [now, sessionId],
      },
    ];

    await this.db.batch(statements);
    return this.getSessionExpense(sessionId);
  }
}
