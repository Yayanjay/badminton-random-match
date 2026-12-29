export type Gender = 'M' | 'F';
export type Sport = 'badminton' | 'padel';
export type SessionStatus = 'active' | 'completed';
export type SessionFormat = 'doubles' | 'singles';
export type GenderRule = 'any' | 'mixed' | 'mens' | 'womens';
export type ScheduleMode = 'round_by_round' | 'full_schedule' | 'americano' | 'mexicano';
export type ScoringMode = 'badminton_rally' | 'padel_social' | 'padel_tournament';
export type PadelDeuceRule = 'golden_point' | 'advantage';
export type PadelMatchFormat = 'one_set' | 'short_set' | 'best_of_3';
export type SessionPlayerStatus = 'active' | 'resting' | 'left';
export type RoundStatus = 'pending' | 'in_progress' | 'completed';
export type MatchStatus = 'pending' | 'completed';
export type ShuttlecockMode = 'unit' | 'tube';
export type PaymentAccountType = 'bank' | 'ewallet';

// --- Multi-Sport Scoring Configs & Tournament Detail ---

export interface BadmintonRallyConfig {
  // Uses session.targetScore (default 21; presets 15, 21, 30)
}

export interface PadelSocialConfig {
  allowDraws: boolean;
  autoComplement: boolean;
}

export interface PadelTournamentConfig {
  matchFormat: PadelMatchFormat;
  deuceRule: PadelDeuceRule;
  superTiebreakSet3: boolean;
}

export type ScoringConfig =
  | BadmintonRallyConfig
  | PadelSocialConfig
  | PadelTournamentConfig;

export interface TournamentSetScore {
  setNumber: 1 | 2 | 3;
  gamesA: number;
  gamesB: number;
  tiebreakA: number | null;
  tiebreakB: number | null;
  isSuperTiebreak: boolean;
  isComplete: boolean;
  winner: 'A' | 'B' | null;
}

export type PadelPointDisplay = '0' | '15' | '30' | '40' | 'AD';

export interface TournamentGameState {
  isTiebreak: boolean;
  isSuperTiebreak: boolean;
  pointsA: number;
  pointsB: number;
  displayA: string;
  displayB: string;
}

export interface TournamentScoreDetail {
  version: 1;
  entryMode: 'live' | 'quick';
  sets: TournamentSetScore[];
  currentGame: TournamentGameState | null;
  isComplete: boolean;
  winner: 'A' | 'B' | null;
  pointHistory?: Array<'A' | 'B'>;
}

export interface QuickSetInput {
  gamesA: number;
  gamesB: number;
  tiebreakA?: number | null;
  tiebreakB?: number | null;
  isSuperTiebreak?: boolean;
}

// --- Badminton Live Scoring & Scoreboard ---

export type BadmintonTeamSide = 'A' | 'B';
export type BadmintonServiceCourt = 'right' | 'left';

export interface BadmintonLiveTeamPositions {
  right: string | null;
  left: string | null;
}

export interface BadmintonLiveScoreDetail {
  version: 1;
  kind: 'badminton_live';
  /** Player IDs ordered as [rightServiceBox, leftServiceBox] (singles: [p1]) */
  initialTeamA: [string] | [string, string];
  initialTeamB: [string] | [string, string];
  /** Team holding service at 0-0 */
  initialServerTeam: BadmintonTeamSide;
  /** false = Team A on left screen half; true = Team A on right screen half */
  sidesSwapped: boolean;
  /** Ordered sequence of rally winners; Tap appends, Undo pops */
  rallyHistory: BadmintonTeamSide[];
  /** Optional match timer timestamps (ms epoch) */
  startedAtMs: number | null;
  endedAtMs: number | null;
  /** Monotonic optimistic-concurrency revision (starts at 0, +1 per saved write) */
  revision: number;
}

export interface BadmintonLiveState {
  scoreA: number;
  scoreB: number;
  servingTeam: BadmintonTeamSide;
  serviceCourt: BadmintonServiceCourt;
  serverPlayerId: string;
  receiverPlayerId: string;
  teamAPositions: BadmintonLiveTeamPositions;
  teamBPositions: BadmintonLiveTeamPositions;
  leftTeam: BadmintonTeamSide;
  rightTeam: BadmintonTeamSide;
  isTargetReached: boolean;
}

export type MatchScoreDetail = TournamentScoreDetail | BadmintonLiveScoreDetail;

export type ErrorCode =
  | 'INVALID_PIN'
  | 'HOST_PIN_NOT_CONFIGURED'
  | 'RATE_LIMITED'
  | 'UNAUTHORIZED'
  | 'FORBIDDEN'
  | 'INSUFFICIENT_PLAYERS'
  | 'ROUND_ALREADY_STARTED'
  | 'SESSION_NOT_ACTIVE'
  | 'UMPIRE_NOT_ENABLED'
  | 'MATCH_ALREADY_COMPLETED'
  | 'REVISION_CONFLICT'
  | 'VALIDATION_ERROR'
  | 'NOT_FOUND'
  | 'PAYLOAD_TOO_LARGE'
  | 'BACKUP_INVALID'
  | 'INTERNAL_ERROR';

export interface ApiErrorEnvelope {
  error: {
    code: ErrorCode;
    message: string;
    details?: Record<string, unknown>;
  };
}

export class AppError extends Error {
  readonly status: number;
  readonly code: ErrorCode;
  readonly details?: Record<string, unknown>;

  constructor(
    status: number,
    code: ErrorCode,
    message: string,
    details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'AppError';
    this.status = status;
    this.code = code;
    this.details = details;
  }

  toEnvelope(): ApiErrorEnvelope {
    return {
      error: {
        code: this.code,
        message: this.message,
        ...(this.details !== undefined ? { details: this.details } : {}),
      },
    };
  }
}

// --- Auth ---

export interface AuthStatusResponse {
  isHost: boolean;
  pinConfigured: boolean;
}

// --- Clubs & Players ---

export interface ClubDto {
  id: string;
  name: string;
  defaultCurrency: string;
  defaultSport: Sport;
  activePlayerCount?: number;
  createdAt: string;
  updatedAt: string;
}

export interface PlayerDto {
  id: string;
  clubId: string;
  name: string;
  gender: Gender | null;
  skillLevel: number;
  isArchived: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface CreateClubInput {
  name: string;
  defaultCurrency?: string;
  defaultSport?: Sport;
}

export interface UpdateClubInput {
  name?: string;
  defaultCurrency?: string;
  defaultSport?: Sport;
}

export interface CreatePlayerInput {
  name: string;
  gender?: Gender | null;
  skillLevel?: number;
}

export interface UpdatePlayerInput {
  name?: string;
  gender?: Gender | null;
  skillLevel?: number;
  isArchived?: boolean;
}

// --- Sessions & Rounds ---

export interface SessionRulesDto {
  skillBalancing: boolean;
  avoidRepeats: boolean;
  fairBenchRotation: boolean;
}

export interface SessionDto {
  id: string;
  clubId: string | null;
  title: string;
  sport: Sport;
  status: SessionStatus;
  format: SessionFormat;
  genderRule: GenderRule;
  scheduleMode: ScheduleMode;
  scoringMode: ScoringMode;
  scoringConfig: ScoringConfig;
  courtCount: number;
  targetScore: number;
  totalRounds: number | null;
  perCourtQueue: boolean;
  umpireEnabled?: boolean;
  rules: SessionRulesDto;
  startedAt: string;
  endedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface SessionListItemDto extends SessionDto {
  playerCount: number;
  roundCount: number;
  hasExpense: boolean;
  paidCount: number;
  payingCount: number;
}

export interface SessionPlayerDto {
  id: string;
  sessionId: string;
  playerId: string | null;
  displayName: string;
  gender: Gender | null;
  skillLevel: number;
  status: SessionPlayerStatus;
  joinRound: number;
  joinPlayOffset: number;
  createdAt: string;
}

export interface RoundWarning {
  code: 'GENDER_FALLBACK';
  courtNumber: number;
  messageKey:
    | 'warnings.gender_fallback_mixed'
    | 'warnings.gender_fallback_mens'
    | 'warnings.gender_fallback_womens';
}

export interface MatchDto {
  id: string;
  roundId: string;
  courtNumber: number;
  teamA: string[];
  teamB: string[];
  teamAScore: number | null;
  teamBScore: number | null;
  scoreDetail: TournamentScoreDetail | null;
  liveScoreDetail?: BadmintonLiveScoreDetail | null;
  status: MatchStatus;
  updatedAt: string;
}

// --- Umpire & Court Scoreboard DTOs ---

export interface SetUmpirePinInput {
  enabled: boolean;
  pin?: string;
}

export interface SetUmpirePinResponse {
  enabled: boolean;
  pin?: string;
  pinVersion: number;
}

export interface UmpireUnlockInput {
  pin: string;
  courtNumber: number;
}

export interface UmpireUnlockResponse {
  isUmpire: true;
  sessionId: string;
  courtNumber: number;
  pinVersion: number;
}

export interface UmpireLockResponse {
  isUmpire: false;
}

export interface CourtScoreboardSessionDto {
  id: string;
  title: string;
  status: SessionStatus;
  sport: Sport;
  format: SessionFormat;
  scheduleMode: ScheduleMode;
  courtCount: number;
  targetScore: number;
  umpireEnabled: boolean;
}

export interface CourtScoreboardAuthDto {
  isHost: boolean;
  isUmpireForCourt: boolean;
}

export interface CourtScoreboardPlayerDto {
  id: string;
  displayName: string;
}

export interface CourtScoreboardMatchDto {
  id: string;
  roundId: string;
  roundNumber: number;
  courtNumber: number;
  status: MatchStatus;
  teamA: CourtScoreboardPlayerDto[];
  teamB: CourtScoreboardPlayerDto[];
  teamAScore: number | null;
  teamBScore: number | null;
  scoreDetail: BadmintonLiveScoreDetail | null;
  liveState: BadmintonLiveState | null;
  updatedAt: string;
}

export interface CourtScoreboardResponse {
  session: CourtScoreboardSessionDto;
  auth: CourtScoreboardAuthDto;
  courtNumber: number;
  match: CourtScoreboardMatchDto | null;
}

export interface LiveScorePatchInput {
  detail: BadmintonLiveScoreDetail;
  expectedRevision?: number;
}

export interface FinishLiveMatchInput {
  detail: BadmintonLiveScoreDetail;
  allowAmericanoOverride?: boolean;
}

export interface BadmintonLiveMatchDto {
  id: string;
  roundId: string;
  courtNumber: number;
  teamA: string[];
  teamB: string[];
  teamAScore: number | null;
  teamBScore: number | null;
  scoreDetail: BadmintonLiveScoreDetail | null;
  status: MatchStatus;
  updatedAt: string;
}

export interface LiveScoreUpdateResponse {
  match: BadmintonLiveMatchDto;
  liveState: BadmintonLiveState;
}

export interface FinishLiveMatchResponse {
  match: BadmintonLiveMatchDto;
  roundStatus: RoundStatus;
  leaderboard: SessionLeaderboardEntry[];
}

export interface RoundDto {
  id: string;
  sessionId: string;
  roundNumber: number;
  status: RoundStatus;
  reshuffleNonce: number;
  warnings: RoundWarning[];
  matches: MatchDto[];
  bench: string[];
  createdAt: string;
  updatedAt: string;
}

export interface SessionLeaderboardEntry {
  sessionPlayerId: string;
  playerId: string | null;
  displayName: string;
  status: SessionPlayerStatus;
  gamesPlayed: number;
  wins: number;
  losses: number;
  draws: number;
  pointsFor: number;
  pointsAgainst: number;
  pointDiff: number;
  americanoPoints: number;
  setsWon?: number;
  setsLost?: number;
  setDiff?: number;
  gamesWon?: number;
  gamesLost?: number;
  gameDiff?: number;
}

export interface AllTimeLeaderboardEntry {
  playerId: string;
  clubId: string | null;
  name: string;
  gender: Gender | null;
  skillLevel: number;
  sessions: number;
  games: number;
  wins: number;
  losses: number;
  draws: number;
  winPct: number;
  pointsFor: number;
  pointsAgainst: number;
  pointDiff: number;
  americanoPoints: number;
  setsWon?: number;
  setsLost?: number;
  setDiff?: number;
  gamesWon?: number;
  gamesLost?: number;
  gameDiff?: number;
}

// --- Expenses ---

export interface SessionExpenseDto {
  id: string;
  sessionId: string;
  currency: string;
  courtFee: number;
  shuttlecockMode: ShuttlecockMode;
  shuttlecockQty: number;
  shuttlecockUnitPrice: number;
  extraFee: number;
  notes: string;
  updatedAt: string;
}

export interface ExpenseParticipantDto {
  expenseId: string | null;
  sessionPlayerId: string;
  displayName: string;
  status: SessionPlayerStatus;
  isExempt: boolean;
  isPaid: boolean;
  shareAmount: number;
  updatedAt: string | null;
}

export interface ExpenseSummaryDto {
  currency: string;
  courtFee: number;
  shuttlecockCost: number;
  extraFee: number;
  totalCost: number;
  exactTotal: number;
  payingCount: number;
  exemptCount: number;
  paidCount: number;
  perPlayerShare: number;
  exactPerPlayerShare: number;
  roundingUnit: number;
  collectedAmount: number;
  remainingAmount: number;
}

export interface SessionExpenseResponse {
  exists: boolean;
  expense: SessionExpenseDto | null;
  participants: ExpenseParticipantDto[];
  summary: ExpenseSummaryDto;
}

export interface UpsertExpenseInput {
  currency: string;
  courtFee: number;
  shuttlecockMode: ShuttlecockMode;
  shuttlecockQty: number;
  shuttlecockUnitPrice: number;
  extraFee: number;
  notes: string;
}

export interface UpdateExpenseParticipantInput {
  isExempt?: boolean;
  isPaid?: boolean;
}

// --- Payment Accounts (Host-Only PII) ---

export interface PaymentAccountDto {
  id: string;
  accountType: PaymentAccountType;
  providerName: string;
  accountNumber: string;
  accountHolder: string;
  notes: string;
  isDefault: boolean;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
}

export interface CreatePaymentAccountInput {
  accountType: PaymentAccountType;
  providerName: string;
  accountNumber: string;
  accountHolder: string;
  notes?: string;
  isDefault?: boolean;
  sortOrder?: number;
}

export interface UpdatePaymentAccountInput {
  accountType?: PaymentAccountType;
  providerName?: string;
  accountNumber?: string;
  accountHolder?: string;
  notes?: string;
  isDefault?: boolean;
  sortOrder?: number;
}

export interface SessionPaymentAccountsResponse {
  sessionId: string;
  usesDefaultFallback: boolean;
  selectedAccountIds: string[];
  selectedAccounts: PaymentAccountDto[];
  allAccounts: PaymentAccountDto[];
}

export interface SetSessionPaymentAccountsInput {
  accountIds: string[];
}

export interface CourtQueueSlotDto {
  courtNumber: number;
  courtMatchNumber: number;
  roundId: string | null;
  roundStatus: RoundStatus | null;
  match: MatchDto | null;
  warnings: RoundWarning[];
  canGenerateNext: boolean;
  freePlayerCount: number;
}

export interface SessionSnapshotDto {
  session: SessionDto;
  players: SessionPlayerDto[];
  rounds: RoundDto[];
  leaderboard: SessionLeaderboardEntry[];
  expense: SessionExpenseResponse;
  freeBench?: string[];
  courtSlots?: CourtQueueSlotDto[];
}

// --- Session Create / Update / Mutation Inputs ---

export interface SessionPlayerSeedInput {
  playerId?: string | null;
  displayName?: string;
  gender?: Gender | null;
  skillLevel?: number;
}

export interface CreateSessionInput {
  clubId?: string | null;
  title: string;
  sport?: Sport;
  format: SessionFormat;
  genderRule?: GenderRule;
  scheduleMode: ScheduleMode;
  scoringMode?: ScoringMode;
  scoringConfig?: ScoringConfig;
  courtCount: number;
  targetScore?: number;
  totalRounds?: number | null;
  perCourtQueue?: boolean;
  skillBalancing?: boolean;
  avoidRepeats?: boolean;
  fairBenchRotation?: boolean;
  players: SessionPlayerSeedInput[];
  generateFirstRound?: boolean;
}

export interface UpdateSessionInput {
  title?: string;
  status?: SessionStatus;
  genderRule?: GenderRule;
  courtCount?: number;
  targetScore?: number;
  totalRounds?: number | null;
  skillBalancing?: boolean;
  avoidRepeats?: boolean;
  fairBenchRotation?: boolean;
}

export interface AddSessionPlayerInput {
  playerId?: string | null;
  displayName?: string;
  gender?: Gender | null;
  skillLevel?: number;
}

export interface UpdateSessionPlayerInput {
  status?: SessionPlayerStatus;
  displayName?: string;
  gender?: Gender | null;
  skillLevel?: number;
}

export interface SwapPlayersInput {
  playerAId: string;
  playerBId: string;
}

export interface UpdateMatchScoreInput {
  teamAScore?: number;
  teamBScore?: number;
  scoreDetail?: TournamentScoreDetail;
  quickSets?: QuickSetInput[];
  allowAmericanoOverride?: boolean;
}

// --- Matchmaking Engine ---

export interface MatchmakingPlayer {
  id: string;
  gender: Gender | null;
  skillLevel: number;
  status: SessionPlayerStatus;
  joinRound: number;
  joinPlayOffset: number;
}

export interface MatchmakingConfig {
  format: SessionFormat;
  genderRule: GenderRule;
  scheduleMode: ScheduleMode;
  scoringMode?: ScoringMode;
  scoringConfig?: ScoringConfig;
  courtCount: number;
  skillBalancing: boolean;
  avoidRepeats: boolean;
  fairBenchRotation: boolean;
}

export interface HistoricalMatch {
  courtNumber: number;
  teamA: string[];
  teamB: string[];
  status?: MatchStatus;
  teamAScore?: number | null;
  teamBScore?: number | null;
  scoreDetail?: TournamentScoreDetail | null;
}

export interface HistoricalRound {
  roundNumber: number;
  matches: HistoricalMatch[];
  bench: string[];
}

export interface GeneratedMatch {
  courtNumber: number;
  teamA: string[];
  teamB: string[];
}

export interface GeneratedRound {
  roundNumber: number;
  reshuffleNonce: number;
  matches: GeneratedMatch[];
  bench: string[];
  warnings: RoundWarning[];
}

// --- Backup Envelope (Schema Version 1) ---

export interface BackupClubRow {
  id: string;
  name: string;
  default_currency: string;
  default_sport?: Sport;
  created_at: string;
  updated_at: string;
}

export interface BackupPlayerRow {
  id: string;
  club_id: string;
  name: string;
  gender: Gender | null;
  skill_level: number;
  is_archived: 0 | 1;
  created_at: string;
  updated_at: string;
}

export interface BackupSessionRow {
  id: string;
  club_id: string | null;
  title: string;
  sport?: Sport;
  status: SessionStatus;
  format: SessionFormat;
  gender_rule: GenderRule;
  schedule_mode: ScheduleMode;
  is_mexicano?: 0 | 1;
  scoring_mode?: ScoringMode;
  scoring_config_json?: string;
  court_count: number;
  target_score: number;
  total_rounds: number | null;
  skill_balancing: 0 | 1;
  avoid_repeats: 0 | 1;
  fair_bench_rotation: 0 | 1;
  per_court_queue: 0 | 1;
  payment_accounts_customized?: 0 | 1;
  started_at: string;
  ended_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface BackupSessionPlayerRow {
  id: string;
  session_id: string;
  player_id: string | null;
  display_name: string;
  gender: Gender | null;
  skill_level: number;
  status: SessionPlayerStatus;
  join_round: number;
  join_play_offset: number;
  created_at: string;
}

export interface BackupRoundRow {
  id: string;
  session_id: string;
  round_number: number;
  status: RoundStatus;
  reshuffle_nonce: number;
  warnings_json: string;
  created_at: string;
  updated_at: string;
}

export interface BackupMatchRow {
  id: string;
  round_id: string;
  court_number: number;
  team_a_p1_id: string;
  team_a_p2_id: string | null;
  team_b_p1_id: string;
  team_b_p2_id: string | null;
  team_a_score: number | null;
  team_b_score: number | null;
  score_detail_json?: string | null;
  status: MatchStatus;
  updated_at: string;
}

export interface BackupRoundBenchRow {
  round_id: string;
  session_player_id: string;
}

export interface BackupSessionExpenseRow {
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

export interface BackupExpenseParticipantRow {
  expense_id: string;
  session_player_id: string;
  is_exempt: 0 | 1;
  is_paid: 0 | 1;
  updated_at: string;
}

export interface BackupPaymentAccountRow {
  id: string;
  account_type: PaymentAccountType;
  provider_name: string;
  account_number: string;
  account_holder: string;
  notes: string;
  is_default: 0 | 1;
  sort_order: number;
  created_at: string;
  updated_at: string;
}

export interface BackupSessionPaymentAccountRow {
  session_id: string;
  payment_account_id: string;
  sort_order: number;
  created_at: string;
}

export interface BackupDataV1 {
  clubs: BackupClubRow[];
  players: BackupPlayerRow[];
  sessions: BackupSessionRow[];
  sessionPlayers: BackupSessionPlayerRow[];
  rounds: BackupRoundRow[];
  matches: BackupMatchRow[];
  roundBenches: BackupRoundBenchRow[];
  sessionExpenses: BackupSessionExpenseRow[];
  expenseParticipants: BackupExpenseParticipantRow[];
  paymentAccounts?: BackupPaymentAccountRow[];
  sessionPaymentAccounts?: BackupSessionPaymentAccountRow[];
}

export interface BackupEnvelopeV1 {
  schemaVersion: 1;
  exportedAt: string;
  app: 'courtmatch' | 'badminton-random-match';
  data: BackupDataV1;
}
