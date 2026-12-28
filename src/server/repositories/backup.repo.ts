import type {
  BackupClubRow,
  BackupEnvelopeV1,
  BackupExpenseParticipantRow,
  BackupMatchRow,
  BackupPaymentAccountRow,
  BackupPlayerRow,
  BackupRoundBenchRow,
  BackupRoundRow,
  BackupSessionExpenseRow,
  BackupSessionPaymentAccountRow,
  BackupSessionPlayerRow,
  BackupSessionRow,
} from '../../shared/types.js';
import type { DbAdapter, SqlStatement } from '../db/adapter.js';

export interface BackupImportCounts {
  clubs: number;
  players: number;
  sessions: number;
  sessionPlayers: number;
  rounds: number;
  matches: number;
  roundBenches: number;
  sessionExpenses: number;
  expenseParticipants: number;
  paymentAccounts: number;
  sessionPaymentAccounts: number;
}

export class BackupRepository {
  constructor(private readonly db: DbAdapter) {}

  async exportBackup(nowIso: string): Promise<BackupEnvelopeV1> {
    const [
      clubs,
      players,
      sessions,
      sessionPlayers,
      rounds,
      matches,
      roundBenches,
      sessionExpenses,
      expenseParticipants,
      paymentAccounts,
      sessionPaymentAccounts,
    ] = await Promise.all([
      this.db.query<BackupClubRow>(
        'SELECT id, name, default_currency, default_sport, created_at, updated_at FROM clubs ORDER BY created_at ASC, id ASC',
      ),
      this.db.query<BackupPlayerRow>(
        'SELECT id, club_id, name, gender, skill_level, is_archived, created_at, updated_at FROM players ORDER BY created_at ASC, id ASC',
      ),
      this.db.query<BackupSessionRow>(
        `SELECT id, club_id, title, status, sport, format, gender_rule, schedule_mode,
                is_mexicano, scoring_mode, scoring_config_json,
                court_count, target_score, total_rounds,
                skill_balancing, avoid_repeats, fair_bench_rotation, per_court_queue,
                payment_accounts_customized,
                started_at, ended_at, created_at, updated_at
         FROM sessions ORDER BY created_at ASC, id ASC`,
      ),
      this.db.query<BackupSessionPlayerRow>(
        `SELECT id, session_id, player_id, display_name, gender, skill_level,
                status, join_round, join_play_offset, created_at
         FROM session_players ORDER BY created_at ASC, id ASC`,
      ),
      this.db.query<BackupRoundRow>(
        `SELECT id, session_id, round_number, status, reshuffle_nonce, warnings_json, created_at, updated_at
         FROM rounds ORDER BY session_id ASC, round_number ASC`,
      ),
      this.db.query<BackupMatchRow>(
        `SELECT id, round_id, court_number, team_a_p1_id, team_a_p2_id, team_b_p1_id, team_b_p2_id,
                team_a_score, team_b_score, score_detail_json, status, updated_at
         FROM matches ORDER BY round_id ASC, court_number ASC`,
      ),
      this.db.query<BackupRoundBenchRow>(
        'SELECT round_id, session_player_id FROM round_benches ORDER BY round_id ASC, session_player_id ASC',
      ),
      this.db.query<BackupSessionExpenseRow>(
        `SELECT id, session_id, currency, court_fee, shuttlecock_mode,
                shuttlecock_qty, shuttlecock_unit_price, extra_fee, notes, updated_at
         FROM session_expenses ORDER BY id ASC`,
      ),
      this.db.query<BackupExpenseParticipantRow>(
        `SELECT expense_id, session_player_id, is_exempt, is_paid, updated_at
         FROM expense_participants ORDER BY expense_id ASC, session_player_id ASC`,
      ),
      this.db.query<BackupPaymentAccountRow>(
        `SELECT id, account_type, provider_name, account_number, account_holder,
                notes, is_default, sort_order, created_at, updated_at
         FROM payment_accounts ORDER BY sort_order ASC, created_at ASC, id ASC`,
      ),
      this.db.query<BackupSessionPaymentAccountRow>(
        `SELECT session_id, payment_account_id, sort_order, created_at
         FROM session_payment_accounts ORDER BY session_id ASC, sort_order ASC, payment_account_id ASC`,
      ),
    ]);

    return {
      schemaVersion: 1,
      exportedAt: nowIso,
      app: 'courtmatch',
      data: {
        clubs,
        players,
        sessions,
        sessionPlayers,
        rounds,
        matches,
        roundBenches,
        sessionExpenses,
        expenseParticipants,
        paymentAccounts,
        sessionPaymentAccounts,
      },
    };
  }

  async importBackupAtomic(envelope: BackupEnvelopeV1): Promise<BackupImportCounts> {
    const { data } = envelope;
    const paymentAccounts = data.paymentAccounts ?? [];
    const sessionPaymentAccounts = data.sessionPaymentAccounts ?? [];

    // Reverse FK order for clean full replacement inside a single atomic transaction
    const statements: SqlStatement[] = [
      { sql: 'DELETE FROM session_payment_accounts' },
      { sql: 'DELETE FROM payment_accounts' },
      { sql: 'DELETE FROM expense_participants' },
      { sql: 'DELETE FROM session_expenses' },
      { sql: 'DELETE FROM round_benches' },
      { sql: 'DELETE FROM matches' },
      { sql: 'DELETE FROM rounds' },
      { sql: 'DELETE FROM session_players' },
      { sql: 'DELETE FROM sessions' },
      { sql: 'DELETE FROM players' },
      { sql: 'DELETE FROM clubs' },
    ];

    // Forward FK order with strictly fixed allowlisted SQL and ? placeholders
    for (const c of data.clubs) {
      statements.push({
        sql: `INSERT INTO clubs (id, name, default_currency, default_sport, created_at, updated_at)
              VALUES (?, ?, ?, ?, ?, ?)`,
        params: [
          c.id,
          c.name,
          c.default_currency,
          c.default_sport ?? 'badminton',
          c.created_at,
          c.updated_at,
        ],
      });
    }

    for (const p of data.players) {
      statements.push({
        sql: `INSERT INTO players (id, club_id, name, gender, skill_level, is_archived, created_at, updated_at)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        params: [
          p.id,
          p.club_id,
          p.name,
          p.gender,
          p.skill_level,
          p.is_archived,
          p.created_at,
          p.updated_at,
        ],
      });
    }

    for (const s of data.sessions) {
      const dbScheduleMode = s.schedule_mode === 'mexicano' ? 'americano' : s.schedule_mode;
      const isMexicano = s.schedule_mode === 'mexicano' ? 1 : (s.is_mexicano ?? 0);
      statements.push({
        sql: `INSERT INTO sessions (
                id, club_id, title, status, sport, format, gender_rule, schedule_mode,
                is_mexicano, scoring_mode, scoring_config_json,
                court_count, target_score, total_rounds,
                skill_balancing, avoid_repeats, fair_bench_rotation, per_court_queue,
                payment_accounts_customized,
                started_at, ended_at, created_at, updated_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        params: [
          s.id,
          s.club_id,
          s.title,
          s.status,
          s.sport ?? 'badminton',
          s.format,
          s.gender_rule,
          dbScheduleMode,
          isMexicano,
          s.scoring_mode ?? 'badminton_rally',
          s.scoring_config_json ?? '{}',
          s.court_count,
          s.target_score,
          s.total_rounds,
          s.skill_balancing,
          s.avoid_repeats,
          s.fair_bench_rotation,
          s.per_court_queue ?? 0,
          s.payment_accounts_customized ?? 0,
          s.started_at,
          s.ended_at,
          s.created_at,
          s.updated_at,
        ],
      });
    }

    for (const sp of data.sessionPlayers) {
      statements.push({
        sql: `INSERT INTO session_players (
                id, session_id, player_id, display_name, gender, skill_level,
                status, join_round, join_play_offset, created_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        params: [
          sp.id,
          sp.session_id,
          sp.player_id,
          sp.display_name,
          sp.gender,
          sp.skill_level,
          sp.status,
          sp.join_round,
          sp.join_play_offset,
          sp.created_at,
        ],
      });
    }

    for (const r of data.rounds) {
      statements.push({
        sql: `INSERT INTO rounds (
                id, session_id, round_number, status, reshuffle_nonce, warnings_json, created_at, updated_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        params: [
          r.id,
          r.session_id,
          r.round_number,
          r.status,
          r.reshuffle_nonce,
          r.warnings_json,
          r.created_at,
          r.updated_at,
        ],
      });
    }

    for (const m of data.matches) {
      statements.push({
        sql: `INSERT INTO matches (
                id, round_id, court_number,
                team_a_p1_id, team_a_p2_id, team_b_p1_id, team_b_p2_id,
                team_a_score, team_b_score, score_detail_json, status, updated_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        params: [
          m.id,
          m.round_id,
          m.court_number,
          m.team_a_p1_id,
          m.team_a_p2_id,
          m.team_b_p1_id,
          m.team_b_p2_id,
          m.team_a_score,
          m.team_b_score,
          m.score_detail_json ?? null,
          m.status,
          m.updated_at,
        ],
      });
    }

    for (const b of data.roundBenches) {
      statements.push({
        sql: 'INSERT INTO round_benches (round_id, session_player_id) VALUES (?, ?)',
        params: [b.round_id, b.session_player_id],
      });
    }

    for (const e of data.sessionExpenses) {
      statements.push({
        sql: `INSERT INTO session_expenses (
                id, session_id, currency, court_fee, shuttlecock_mode,
                shuttlecock_qty, shuttlecock_unit_price, extra_fee, notes, updated_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        params: [
          e.id,
          e.session_id,
          e.currency,
          e.court_fee,
          e.shuttlecock_mode,
          e.shuttlecock_qty,
          e.shuttlecock_unit_price,
          e.extra_fee,
          e.notes,
          e.updated_at,
        ],
      });
    }

    for (const ep of data.expenseParticipants) {
      statements.push({
        sql: `INSERT INTO expense_participants (
                expense_id, session_player_id, is_exempt, is_paid, updated_at
              ) VALUES (?, ?, ?, ?, ?)`,
        params: [
          ep.expense_id,
          ep.session_player_id,
          ep.is_exempt,
          ep.is_paid,
          ep.updated_at,
        ],
      });
    }

    for (const pa of paymentAccounts) {
      statements.push({
        sql: `INSERT INTO payment_accounts (
                id, account_type, provider_name, account_number, account_holder,
                notes, is_default, sort_order, created_at, updated_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        params: [
          pa.id,
          pa.account_type,
          pa.provider_name,
          pa.account_number,
          pa.account_holder,
          pa.notes,
          pa.is_default,
          pa.sort_order,
          pa.created_at,
          pa.updated_at,
        ],
      });
    }

    for (const spa of sessionPaymentAccounts) {
      statements.push({
        sql: `INSERT INTO session_payment_accounts (
                session_id, payment_account_id, sort_order, created_at
              ) VALUES (?, ?, ?, ?)`,
        params: [spa.session_id, spa.payment_account_id, spa.sort_order, spa.created_at],
      });
    }

    await this.db.batch(statements);

    return {
      clubs: data.clubs.length,
      players: data.players.length,
      sessions: data.sessions.length,
      sessionPlayers: data.sessionPlayers.length,
      rounds: data.rounds.length,
      matches: data.matches.length,
      roundBenches: data.roundBenches.length,
      sessionExpenses: data.sessionExpenses.length,
      expenseParticipants: data.expenseParticipants.length,
      paymentAccounts: paymentAccounts.length,
      sessionPaymentAccounts: sessionPaymentAccounts.length,
    };
  }
}
