import {
  MAX_BADMINTON_LIVE_JSON_BYTES,
  validateBadmintonLiveScoreDetail,
  type BadmintonLiveMatchValidationContext,
} from './scoring/badminton-live.js';
import {
  MAX_SCORE_DETAIL_BYTES,
  parseQuickSetScores,
  validateTournamentScoreDetail,
} from './scoring/padel-tourney.js';
import {
  getSportConfig,
  hasForbiddenProtoKey,
  isPlainObject,
  isScoringMode,
  isSport,
  parseStrictScoringConfigJson,
  resolveSessionScoringForCreate,
  utf8ByteLength,
  validateScoringModeForSport,
  validateSport,
} from './sports.js';
import {
  AppError,
  type AddSessionPlayerInput,
  type BackupClubRow,
  type BackupEnvelopeV1,
  type BackupExpenseParticipantRow,
  type BackupMatchRow,
  type BackupPaymentAccountRow,
  type BackupPlayerRow,
  type BackupRoundBenchRow,
  type BackupRoundRow,
  type BackupSessionExpenseRow,
  type BackupSessionPaymentAccountRow,
  type BackupSessionPlayerRow,
  type BackupSessionRow,
  type CreateClubInput,
  type CreatePaymentAccountInput,
  type CreatePlayerInput,
  type CreateSessionInput,
  type ExpenseSummaryDto,
  type FinishLiveMatchInput,
  type Gender,
  type GenderRule,
  type LiveScorePatchInput,
  type MatchStatus,
  type PadelTournamentConfig,
  type PaymentAccountType,
  type QuickSetInput,
  type RoundStatus,
  type ScheduleMode,
  type ScoringConfig,
  type ScoringMode,
  type SessionFormat,
  type SessionPlayerSeedInput,
  type SessionPlayerStatus,
  type SessionStatus,
  type SetSessionPaymentAccountsInput,
  type SetUmpirePinInput,
  type ShuttlecockMode,
  type Sport,
  type SwapPlayersInput,
  type TournamentScoreDetail,
  type UmpireUnlockInput,
  type UpdateClubInput,
  type UpdateExpenseParticipantInput,
  type UpdatePaymentAccountInput,
  type UpdatePlayerInput,
  type UpdateSessionInput,
  type UpdateSessionPlayerInput,
  type UpsertExpenseInput,
} from './types.js';

export const MAX_BACKUP_BYTES = 5 * 1024 * 1024; // 5 MB
export const MAX_PAYMENT_ACCOUNTS = 20;

const GENDERS = new Set<string>(['M', 'F']);
const SESSION_STATUSES = new Set<string>(['active', 'completed']);
const FORMATS = new Set<string>(['doubles', 'singles']);
const GENDER_RULES = new Set<string>(['any', 'mixed', 'mens', 'womens']);
const SCHEDULE_MODES = new Set<string>(['round_by_round', 'full_schedule', 'americano', 'mexicano']);
const SP_STATUSES = new Set<string>(['active', 'resting', 'left']);
const ROUND_STATUSES = new Set<string>(['pending', 'in_progress', 'completed']);
const MATCH_STATUSES = new Set<string>(['pending', 'completed']);
const SHUTTLECOCK_MODES = new Set<string>(['unit', 'tube']);
const PAYMENT_ACCOUNT_TYPES = new Set<string>(['bank', 'ewallet']);
const CONTROL_CHAR_RE = /[\x00-\x1F\x7F]/;
const ACCOUNT_NUMBER_RE = /^[A-Za-z0-9\s\-+().]+$/;

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function isNonEmptyString(v: unknown, minLen: number, maxLen: number): v is string {
  if (typeof v !== 'string') return false;
  const trimmed = v.trim();
  return trimmed.length >= minLen && trimmed.length <= maxLen;
}

function isIntInRange(v: unknown, min: number, max: number): v is number {
  return typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max;
}

function isBool01(v: unknown): v is 0 | 1 {
  return v === 0 || v === 1;
}

function failValidation(message: string, details?: Record<string, unknown>): never {
  throw new AppError(400, 'VALIDATION_ERROR', message, details);
}

function failBackup(message: string, details?: Record<string, unknown>): never {
  throw new AppError(400, 'BACKUP_INVALID', message, details);
}

function parseGender(v: unknown, field = 'gender'): Gender | null {
  if (v === undefined || v === null || v === '') return null;
  if (typeof v === 'string' && GENDERS.has(v)) return v as Gender;
  failValidation(`Invalid ${field}: must be "M", "F", or null.`, { field });
}

function parseCurrency(v: unknown, field = 'currency'): string {
  if (typeof v !== 'string') {
    failValidation(`${field} must be a string.`, { field });
  }
  const trimmed = v.trim().toUpperCase();
  if (trimmed.length < 1 || trimmed.length > 8) {
    failValidation(`${field} must be 1 to 8 characters.`, { field });
  }
  return trimmed;
}

// --- Sport Query Helper ---

export function parseSportFilterQuery(raw: string | undefined): Sport | 'all' {
  if (raw === undefined || raw === '') return 'all';
  if (raw === 'all' || raw === 'badminton' || raw === 'padel') {
    return raw;
  }
  failValidation('sport must be "badminton", "padel", or "all".', { field: 'sport' });
}

// --- Clubs ---

export function validateCreateClub(body: unknown): CreateClubInput {
  if (!isRecord(body)) failValidation('Request body must be a JSON object.');
  if (!isNonEmptyString(body.name, 1, 80)) {
    failValidation('Club name must be 1 to 80 characters.', { field: 'name' });
  }
  const defaultCurrency =
    body.defaultCurrency !== undefined
      ? parseCurrency(body.defaultCurrency, 'defaultCurrency')
      : 'IDR';
  const defaultSport: Sport =
    body.defaultSport !== undefined
      ? validateSport(body.defaultSport, 'defaultSport')
      : 'badminton';
  return { name: body.name.trim(), defaultCurrency, defaultSport };
}

export function validateUpdateClub(body: unknown): UpdateClubInput {
  if (!isRecord(body)) failValidation('Request body must be a JSON object.');
  const out: UpdateClubInput = {};
  if (body.name !== undefined) {
    if (!isNonEmptyString(body.name, 1, 80)) {
      failValidation('Club name must be 1 to 80 characters.', { field: 'name' });
    }
    out.name = body.name.trim();
  }
  if (body.defaultCurrency !== undefined) {
    out.defaultCurrency = parseCurrency(body.defaultCurrency, 'defaultCurrency');
  }
  if (body.defaultSport !== undefined) {
    out.defaultSport = validateSport(body.defaultSport, 'defaultSport');
  }
  if (Object.keys(out).length === 0) {
    failValidation('At least one field must be provided to update a club.');
  }
  return out;
}

// --- Players ---

function validateSinglePlayerInput(item: unknown, index?: number): CreatePlayerInput {
  const prefix = index !== undefined ? `players[${index}].` : '';
  if (!isRecord(item)) failValidation(`${prefix}player must be an object.`);
  if (!isNonEmptyString(item.name, 1, 60)) {
    failValidation(`${prefix}name must be 1 to 60 characters.`, { field: `${prefix}name` });
  }
  const gender = parseGender(item.gender, `${prefix}gender`);
  let skillLevel = 3;
  if (item.skillLevel !== undefined) {
    if (!isIntInRange(item.skillLevel, 1, 5)) {
      failValidation(`${prefix}skillLevel must be an integer between 1 and 5.`, {
        field: `${prefix}skillLevel`,
      });
    }
    skillLevel = item.skillLevel;
  }
  return { name: item.name.trim(), gender, skillLevel };
}

export function validateCreatePlayers(body: unknown): {
  isBatch: boolean;
  players: CreatePlayerInput[];
} {
  if (Array.isArray(body)) {
    if (body.length === 0 || body.length > 200) {
      failValidation('Batch player array must contain 1 to 200 players.');
    }
    return {
      isBatch: true,
      players: body.map((item, i) => validateSinglePlayerInput(item, i)),
    };
  }
  if (isRecord(body) && Array.isArray(body.players)) {
    if (body.players.length === 0 || body.players.length > 200) {
      failValidation('Batch players array must contain 1 to 200 players.');
    }
    return {
      isBatch: true,
      players: body.players.map((item, i) => validateSinglePlayerInput(item, i)),
    };
  }
  return { isBatch: false, players: [validateSinglePlayerInput(body)] };
}

export function validateUpdatePlayer(body: unknown): UpdatePlayerInput {
  if (!isRecord(body)) failValidation('Request body must be a JSON object.');
  const out: UpdatePlayerInput = {};
  if (body.name !== undefined) {
    if (!isNonEmptyString(body.name, 1, 60)) {
      failValidation('Player name must be 1 to 60 characters.', { field: 'name' });
    }
    out.name = body.name.trim();
  }
  if (body.gender !== undefined) {
    out.gender = parseGender(body.gender, 'gender');
  }
  if (body.skillLevel !== undefined) {
    if (!isIntInRange(body.skillLevel, 1, 5)) {
      failValidation('skillLevel must be an integer between 1 and 5.', { field: 'skillLevel' });
    }
    out.skillLevel = body.skillLevel;
  }
  if (body.isArchived !== undefined) {
    if (typeof body.isArchived !== 'boolean') {
      failValidation('isArchived must be a boolean.', { field: 'isArchived' });
    }
    out.isArchived = body.isArchived;
  }
  if (Object.keys(out).length === 0) {
    failValidation('At least one field must be provided to update a player.');
  }
  return out;
}

// --- Sessions ---

function validateSessionPlayerSeed(item: unknown, index: number): SessionPlayerSeedInput {
  if (!isRecord(item)) failValidation(`players[${index}] must be an object.`);
  let playerId: string | null = null;
  if (item.playerId !== undefined && item.playerId !== null) {
    if (!isNonEmptyString(item.playerId, 1, 128)) {
      failValidation(`players[${index}].playerId must be a non-empty string or null.`);
    }
    playerId = item.playerId.trim();
  }
  let displayName: string | undefined;
  if (item.displayName !== undefined) {
    if (!isNonEmptyString(item.displayName, 1, 60)) {
      failValidation(`players[${index}].displayName must be 1 to 60 characters.`);
    }
    displayName = item.displayName.trim();
  }
  if (!playerId && !displayName) {
    failValidation(`players[${index}] requires displayName (or a valid club playerId).`);
  }
  const gender = item.gender !== undefined ? parseGender(item.gender, `players[${index}].gender`) : undefined;
  let skillLevel: number | undefined;
  if (item.skillLevel !== undefined) {
    if (!isIntInRange(item.skillLevel, 1, 5)) {
      failValidation(`players[${index}].skillLevel must be an integer between 1 and 5.`);
    }
    skillLevel = item.skillLevel;
  }
  return { playerId, displayName, gender, skillLevel };
}

export function validateCreateSession(
  body: unknown,
  opts?: { defaultSport?: Sport },
): CreateSessionInput {
  if (!isRecord(body)) failValidation('Request body must be a JSON object.');

  let clubId: string | null = null;
  if (body.clubId !== undefined && body.clubId !== null) {
    if (!isNonEmptyString(body.clubId, 1, 128)) {
      failValidation('clubId must be a non-empty string or null.', { field: 'clubId' });
    }
    clubId = body.clubId.trim();
  }

  if (!isNonEmptyString(body.title, 1, 100)) {
    failValidation('Session title must be 1 to 100 characters.', { field: 'title' });
  }

  const { sport, scoringMode, scoringConfig } = resolveSessionScoringForCreate({
    sport: body.sport,
    defaultSport: opts?.defaultSport ?? 'badminton',
    scoringMode: body.scoringMode,
    scoringConfig: body.scoringConfig,
  });

  if (typeof body.format !== 'string' || !FORMATS.has(body.format)) {
    failValidation('format must be "doubles" or "singles".', { field: 'format' });
  }
  const format = body.format as SessionFormat;

  const genderRuleRaw = body.genderRule ?? 'any';
  if (typeof genderRuleRaw !== 'string' || !GENDER_RULES.has(genderRuleRaw)) {
    failValidation('genderRule must be "any", "mixed", "mens", or "womens".', {
      field: 'genderRule',
    });
  }
  const genderRule = genderRuleRaw as GenderRule;

  if (typeof body.scheduleMode !== 'string' || !SCHEDULE_MODES.has(body.scheduleMode)) {
    failValidation(
      'scheduleMode must be "round_by_round", "full_schedule", "americano", or "mexicano".',
      { field: 'scheduleMode' },
    );
  }
  const scheduleMode = body.scheduleMode as ScheduleMode;

  if (scheduleMode === 'mexicano' && format !== 'doubles') {
    failValidation('Mexicano mode requires doubles format.', {
      field: 'format',
      scheduleMode,
    });
  }

  if (!isIntInRange(body.courtCount, 1, 6)) {
    failValidation('courtCount must be an integer between 1 and 6.', { field: 'courtCount' });
  }

  const defaultTarget = getSportConfig(sport).defaultTargetScore;
  const targetScore = body.targetScore ?? defaultTarget;
  if (!isIntInRange(targetScore, 1, 99)) {
    failValidation('targetScore must be an integer between 1 and 99.', { field: 'targetScore' });
  }

  let totalRounds: number | null = null;
  if (body.totalRounds !== undefined && body.totalRounds !== null) {
    if (!isIntInRange(body.totalRounds, 1, 20)) {
      failValidation('totalRounds must be an integer between 1 and 20.', { field: 'totalRounds' });
    }
    totalRounds = body.totalRounds;
  } else if (scheduleMode === 'full_schedule') {
    totalRounds = 6;
  }

  const parseBool = (val: unknown, def: boolean, field: string): boolean => {
    if (val === undefined) return def;
    if (typeof val !== 'boolean') failValidation(`${field} must be a boolean.`, { field });
    return val;
  };

  const perCourtQueue = parseBool(body.perCourtQueue, false, 'perCourtQueue');
  if (perCourtQueue && (scheduleMode !== 'round_by_round' || body.courtCount < 2)) {
    failValidation(
      'perCourtQueue is only supported when scheduleMode is "round_by_round" and courtCount >= 2.',
      { field: 'perCourtQueue' },
    );
  }

  const skillBalancing = parseBool(body.skillBalancing, true, 'skillBalancing');
  let avoidRepeats = parseBool(body.avoidRepeats, true, 'avoidRepeats');
  let fairBenchRotation = parseBool(body.fairBenchRotation, true, 'fairBenchRotation');

  // Americano and Mexicano force avoidRepeats and fairBenchRotation ON
  if (scheduleMode === 'americano' || scheduleMode === 'mexicano') {
    avoidRepeats = true;
    fairBenchRotation = true;
  }

  if (!Array.isArray(body.players)) {
    failValidation('players must be an array.', { field: 'players' });
  }
  if (body.players.length > 64) {
    failValidation('Maximum 64 players per session.', { field: 'players' });
  }
  const players = body.players.map((p, idx) => validateSessionPlayerSeed(p, idx));

  const generateFirstRound = parseBool(
    body.generateFirstRound,
    perCourtQueue,
    'generateFirstRound',
  );

  return {
    clubId,
    title: body.title.trim(),
    sport,
    format,
    genderRule,
    scheduleMode,
    scoringMode,
    scoringConfig,
    courtCount: body.courtCount,
    targetScore,
    totalRounds,
    perCourtQueue,
    skillBalancing,
    avoidRepeats,
    fairBenchRotation,
    players,
    generateFirstRound,
  };
}

export function validateUpdateSession(body: unknown): UpdateSessionInput {
  if (!isRecord(body)) failValidation('Request body must be a JSON object.');
  if (body.perCourtQueue !== undefined) {
    failValidation('perCourtQueue cannot be modified after session creation.', {
      field: 'perCourtQueue',
    });
  }
  const out: UpdateSessionInput = {};

  if (body.title !== undefined) {
    if (!isNonEmptyString(body.title, 1, 100)) {
      failValidation('title must be 1 to 100 characters.', { field: 'title' });
    }
    out.title = body.title.trim();
  }
  if (body.status !== undefined) {
    if (typeof body.status !== 'string' || !SESSION_STATUSES.has(body.status)) {
      failValidation('status must be "active" or "completed".', { field: 'status' });
    }
    out.status = body.status as SessionStatus;
  }
  if (body.genderRule !== undefined) {
    if (typeof body.genderRule !== 'string' || !GENDER_RULES.has(body.genderRule)) {
      failValidation('genderRule must be "any", "mixed", "mens", or "womens".', {
        field: 'genderRule',
      });
    }
    out.genderRule = body.genderRule as GenderRule;
  }
  if (body.courtCount !== undefined) {
    if (!isIntInRange(body.courtCount, 1, 6)) {
      failValidation('courtCount must be an integer between 1 and 6.', { field: 'courtCount' });
    }
    out.courtCount = body.courtCount;
  }
  if (body.targetScore !== undefined) {
    if (!isIntInRange(body.targetScore, 1, 99)) {
      failValidation('targetScore must be an integer between 1 and 99.', { field: 'targetScore' });
    }
    out.targetScore = body.targetScore;
  }
  if (body.totalRounds !== undefined) {
    if (body.totalRounds === null) {
      out.totalRounds = null;
    } else if (isIntInRange(body.totalRounds, 1, 20)) {
      out.totalRounds = body.totalRounds;
    } else {
      failValidation('totalRounds must be null or an integer between 1 and 20.', {
        field: 'totalRounds',
      });
    }
  }
  if (body.skillBalancing !== undefined) {
    if (typeof body.skillBalancing !== 'boolean') {
      failValidation('skillBalancing must be a boolean.', { field: 'skillBalancing' });
    }
    out.skillBalancing = body.skillBalancing;
  }
  if (body.avoidRepeats !== undefined) {
    if (typeof body.avoidRepeats !== 'boolean') {
      failValidation('avoidRepeats must be a boolean.', { field: 'avoidRepeats' });
    }
    out.avoidRepeats = body.avoidRepeats;
  }
  if (body.fairBenchRotation !== undefined) {
    if (typeof body.fairBenchRotation !== 'boolean') {
      failValidation('fairBenchRotation must be a boolean.', { field: 'fairBenchRotation' });
    }
    out.fairBenchRotation = body.fairBenchRotation;
  }

  if (Object.keys(out).length === 0) {
    failValidation('At least one field must be provided to update a session.');
  }
  return out;
}

export function validateAddSessionPlayer(body: unknown): AddSessionPlayerInput {
  return validateSessionPlayerSeed(body, 0);
}

export function validateUpdateSessionPlayer(body: unknown): UpdateSessionPlayerInput {
  if (!isRecord(body)) failValidation('Request body must be a JSON object.');
  const out: UpdateSessionPlayerInput = {};
  if (body.status !== undefined) {
    if (typeof body.status !== 'string' || !SP_STATUSES.has(body.status)) {
      failValidation('status must be "active", "resting", or "left".', { field: 'status' });
    }
    out.status = body.status as SessionPlayerStatus;
  }
  if (body.displayName !== undefined) {
    if (!isNonEmptyString(body.displayName, 1, 60)) {
      failValidation('displayName must be 1 to 60 characters.', { field: 'displayName' });
    }
    out.displayName = body.displayName.trim();
  }
  if (body.gender !== undefined) {
    out.gender = parseGender(body.gender, 'gender');
  }
  if (body.skillLevel !== undefined) {
    if (!isIntInRange(body.skillLevel, 1, 5)) {
      failValidation('skillLevel must be an integer between 1 and 5.', { field: 'skillLevel' });
    }
    out.skillLevel = body.skillLevel;
  }
  if (Object.keys(out).length === 0) {
    failValidation('At least one field must be provided to update a session player.');
  }
  return out;
}

// --- Swap & Scoring ---

export function validateSwapPlayers(body: unknown): SwapPlayersInput {
  if (!isRecord(body)) failValidation('Request body must be a JSON object.');
  if (!isNonEmptyString(body.playerAId, 1, 128) || !isNonEmptyString(body.playerBId, 1, 128)) {
    failValidation('Both playerAId and playerBId must be non-empty strings.');
  }
  const playerAId = body.playerAId.trim();
  const playerBId = body.playerBId.trim();
  if (playerAId === playerBId) {
    failValidation('playerAId and playerBId must be different players.');
  }
  return { playerAId, playerBId };
}

export function validateUpdateMatchScore(body: unknown): {
  teamAScore: number;
  teamBScore: number;
  allowAmericanoOverride: boolean;
} {
  if (!isRecord(body)) failValidation('Request body must be a JSON object.');
  if (!isIntInRange(body.teamAScore, 0, 99)) {
    failValidation('teamAScore must be an integer between 0 and 99.', { field: 'teamAScore' });
  }
  if (!isIntInRange(body.teamBScore, 0, 99)) {
    failValidation('teamBScore must be an integer between 0 and 99.', { field: 'teamBScore' });
  }
  let allowAmericanoOverride = false;
  if (body.allowAmericanoOverride !== undefined) {
    if (typeof body.allowAmericanoOverride !== 'boolean') {
      failValidation('allowAmericanoOverride must be a boolean.', {
        field: 'allowAmericanoOverride',
      });
    }
    allowAmericanoOverride = body.allowAmericanoOverride;
  }
  return {
    teamAScore: body.teamAScore,
    teamBScore: body.teamBScore,
    allowAmericanoOverride,
  };
}

const TOURNAMENT_PATCH_ALLOWED_KEYS = new Set<string>(['scoreDetail', 'quickSets']);

export function validateTournamentScorePatch(
  body: unknown,
  config: PadelTournamentConfig,
): TournamentScoreDetail {
  if (!isPlainObject(body)) {
    failValidation('Request body must be a plain JSON object.');
  }
  if (hasForbiddenProtoKey(body)) {
    failValidation('Request body contains forbidden property name.');
  }
  for (const key of Object.getOwnPropertyNames(body)) {
    if (!TOURNAMENT_PATCH_ALLOWED_KEYS.has(key)) {
      failValidation(`Unknown key "${key}" in tournament score payload.`, { field: key });
    }
  }

  const hasScoreDetail = body.scoreDetail !== undefined;
  const hasQuickSets = body.quickSets !== undefined;

  if (hasScoreDetail === hasQuickSets) {
    failValidation(
      'Tournament score update must provide exactly one of scoreDetail or quickSets.',
    );
  }

  if (hasScoreDetail) {
    let serialized: string;
    try {
      serialized = JSON.stringify(body.scoreDetail);
    } catch {
      failValidation('scoreDetail must be serializable JSON.', { field: 'scoreDetail' });
    }
    if (utf8ByteLength(serialized) > MAX_SCORE_DETAIL_BYTES) {
      failValidation(`scoreDetail exceeds maximum size of ${MAX_SCORE_DETAIL_BYTES} bytes.`, {
        field: 'scoreDetail',
        maxBytes: MAX_SCORE_DETAIL_BYTES,
      });
    }
    try {
      return validateTournamentScoreDetail(body.scoreDetail, config);
    } catch (err) {
      if (err instanceof AppError && err.code === 'VALIDATION_ERROR') throw err;
      failValidation(err instanceof Error ? err.message : 'Invalid scoreDetail.');
    }
  }

  // quickSets
  if (!Array.isArray(body.quickSets) || body.quickSets.length < 1 || body.quickSets.length > 3) {
    failValidation('quickSets must be an array of 1 to 3 set entries.', { field: 'quickSets' });
  }
  try {
    return parseQuickSetScores(body.quickSets as QuickSetInput[], config);
  } catch (err) {
    if (err instanceof AppError && err.code === 'VALIDATION_ERROR') throw err;
    failValidation(err instanceof Error ? err.message : 'Invalid quickSets.');
  }
}

// --- Umpire PIN & Badminton Live Scoring ---

const UMPIRE_PIN_RE = /^\d{4,6}$/;
const SET_UMPIRE_PIN_ALLOWED_KEYS = new Set<string>(['enabled', 'pin']);
const UMPIRE_UNLOCK_ALLOWED_KEYS = new Set<string>(['pin', 'courtNumber']);
const LIVE_SCORE_PATCH_ALLOWED_KEYS = new Set<string>(['detail', 'expectedRevision']);
const FINISH_LIVE_ALLOWED_KEYS = new Set<string>(['detail', 'allowAmericanoOverride']);

function assertPlainObjectWithAllowedKeys(
  body: unknown,
  allowedKeys: ReadonlySet<string>,
  contextName: string,
): Record<string, unknown> {
  if (!isPlainObject(body)) {
    failValidation(`${contextName} must be a plain JSON object.`);
  }
  if (hasForbiddenProtoKey(body)) {
    failValidation(`${contextName} contains forbidden property name.`);
  }
  for (const key of Object.getOwnPropertyNames(body)) {
    if (!allowedKeys.has(key)) {
      failValidation(`Unknown key "${key}" in ${contextName}.`, { field: key });
    }
  }
  return body;
}

export function validateCourtNumberParam(raw: string, maxCourt = 6): number {
  if (typeof raw !== 'string' || !/^\d+$/.test(raw)) {
    failValidation(`courtNumber must be an integer between 1 and ${maxCourt}.`, {
      field: 'courtNumber',
    });
  }
  const courtNumber = Number(raw);
  if (!Number.isInteger(courtNumber) || courtNumber < 1 || courtNumber > maxCourt) {
    failValidation(`courtNumber must be an integer between 1 and ${maxCourt}.`, {
      field: 'courtNumber',
    });
  }
  return courtNumber;
}

export function validateSetUmpirePin(body: unknown): SetUmpirePinInput {
  const obj = assertPlainObjectWithAllowedKeys(
    body,
    SET_UMPIRE_PIN_ALLOWED_KEYS,
    'umpire PIN payload',
  );

  if (typeof obj.enabled !== 'boolean') {
    failValidation('enabled must be a boolean.', { field: 'enabled' });
  }

  if (!obj.enabled) {
    if (obj.pin !== undefined) {
      failValidation('pin must not be provided when disabling umpire PIN.', { field: 'pin' });
    }
    return { enabled: false };
  }

  if (obj.pin !== undefined) {
    if (typeof obj.pin !== 'string' || !UMPIRE_PIN_RE.test(obj.pin)) {
      failValidation('pin must be 4 to 6 numeric digits.', { field: 'pin' });
    }
    return { enabled: true, pin: obj.pin };
  }

  return { enabled: true };
}

export function validateUmpireUnlock(body: unknown): UmpireUnlockInput {
  const obj = assertPlainObjectWithAllowedKeys(
    body,
    UMPIRE_UNLOCK_ALLOWED_KEYS,
    'umpire unlock payload',
  );

  if (typeof obj.pin !== 'string' || !UMPIRE_PIN_RE.test(obj.pin)) {
    failValidation('pin must be 4 to 6 numeric digits.', { field: 'pin' });
  }

  if (!isIntInRange(obj.courtNumber, 1, 6)) {
    failValidation('courtNumber must be an integer between 1 and 6.', {
      field: 'courtNumber',
    });
  }

  return {
    pin: obj.pin,
    courtNumber: obj.courtNumber,
  };
}

export function validateLiveScorePatch(
  body: unknown,
  matchContext: BadmintonLiveMatchValidationContext,
): LiveScorePatchInput {
  const obj = assertPlainObjectWithAllowedKeys(
    body,
    LIVE_SCORE_PATCH_ALLOWED_KEYS,
    'live score payload',
  );

  if (obj.detail === undefined) {
    failValidation('detail is required.', { field: 'detail' });
  }

  const detail = validateBadmintonLiveScoreDetail(obj.detail, matchContext);

  let expectedRevision: number | undefined;
  if (obj.expectedRevision !== undefined) {
    if (
      typeof obj.expectedRevision !== 'number' ||
      !Number.isSafeInteger(obj.expectedRevision) ||
      obj.expectedRevision < 0
    ) {
      failValidation('expectedRevision must be a non-negative integer.', {
        field: 'expectedRevision',
      });
    }
    expectedRevision = obj.expectedRevision;
  }

  return expectedRevision !== undefined ? { detail, expectedRevision } : { detail };
}

export function validateFinishLiveMatch(
  body: unknown,
  matchContext: BadmintonLiveMatchValidationContext,
): FinishLiveMatchInput {
  const obj = assertPlainObjectWithAllowedKeys(
    body,
    FINISH_LIVE_ALLOWED_KEYS,
    'finish live match payload',
  );

  if (obj.detail === undefined) {
    failValidation('detail is required.', { field: 'detail' });
  }

  const detail = validateBadmintonLiveScoreDetail(obj.detail, matchContext);

  let allowAmericanoOverride = false;
  if (obj.allowAmericanoOverride !== undefined) {
    if (typeof obj.allowAmericanoOverride !== 'boolean') {
      failValidation('allowAmericanoOverride must be a boolean.', {
        field: 'allowAmericanoOverride',
      });
    }
    allowAmericanoOverride = obj.allowAmericanoOverride;
  }

  return { detail, allowAmericanoOverride };
}

// --- Expenses & Deterministic Cost Splitting ---

export function validateUpsertExpense(body: unknown): UpsertExpenseInput {
  if (!isRecord(body)) failValidation('Request body must be a JSON object.');
  const currency = body.currency !== undefined ? parseCurrency(body.currency, 'currency') : 'IDR';
  const courtFee = body.courtFee ?? 0;
  if (!isIntInRange(courtFee, 0, 1_000_000_000)) {
    failValidation('courtFee must be a non-negative integer.', { field: 'courtFee' });
  }
  const shuttlecockModeRaw = body.shuttlecockMode ?? 'unit';
  if (typeof shuttlecockModeRaw !== 'string' || !SHUTTLECOCK_MODES.has(shuttlecockModeRaw)) {
    failValidation('shuttlecockMode must be "unit" or "tube".', { field: 'shuttlecockMode' });
  }
  const shuttlecockQty = body.shuttlecockQty ?? 0;
  if (!isIntInRange(shuttlecockQty, 0, 10_000)) {
    failValidation('shuttlecockQty must be a non-negative integer.', { field: 'shuttlecockQty' });
  }
  const shuttlecockUnitPrice = body.shuttlecockUnitPrice ?? 0;
  if (!isIntInRange(shuttlecockUnitPrice, 0, 1_000_000_000)) {
    failValidation('shuttlecockUnitPrice must be a non-negative integer.', {
      field: 'shuttlecockUnitPrice',
    });
  }
  const extraFee = body.extraFee ?? 0;
  if (!isIntInRange(extraFee, 0, 1_000_000_000)) {
    failValidation('extraFee must be a non-negative integer.', { field: 'extraFee' });
  }
  const notes = body.notes ?? '';
  if (typeof notes !== 'string' || notes.length > 500) {
    failValidation('notes must be a string up to 500 characters.', { field: 'notes' });
  }
  return {
    currency,
    courtFee,
    shuttlecockMode: shuttlecockModeRaw as ShuttlecockMode,
    shuttlecockQty,
    shuttlecockUnitPrice,
    extraFee,
    notes: notes.trim(),
  };
}

export function validateUpdateExpenseParticipant(body: unknown): UpdateExpenseParticipantInput {
  if (!isRecord(body)) failValidation('Request body must be a JSON object.');
  const out: UpdateExpenseParticipantInput = {};
  if (body.isExempt !== undefined) {
    if (typeof body.isExempt !== 'boolean') {
      failValidation('isExempt must be a boolean.', { field: 'isExempt' });
    }
    out.isExempt = body.isExempt;
  }
  if (body.isPaid !== undefined) {
    if (typeof body.isPaid !== 'boolean') {
      failValidation('isPaid must be a boolean.', { field: 'isPaid' });
    }
    out.isPaid = body.isPaid;
  }
  if (Object.keys(out).length === 0) {
    failValidation('At least one of isExempt or isPaid must be provided.');
  }
  return out;
}

// --- Payment Accounts (Host-Only) ---

function parsePaymentAccountText(
  v: unknown,
  field: string,
  minLen: number,
  maxLen: number,
): string {
  if (typeof v !== 'string') {
    failValidation(`${field} must be a string.`, { field });
  }
  if (CONTROL_CHAR_RE.test(v)) {
    failValidation(`${field} must not contain control characters or newlines.`, { field });
  }
  const trimmed = v.trim();
  if (trimmed.length < minLen || trimmed.length > maxLen) {
    failValidation(`${field} must be ${minLen} to ${maxLen} characters.`, { field });
  }
  return trimmed;
}

function parsePaymentAccountNumber(v: unknown, field = 'accountNumber'): string {
  const trimmed = parsePaymentAccountText(v, field, 1, 40);
  if (!ACCOUNT_NUMBER_RE.test(trimmed)) {
    failValidation(
      `${field} may only contain letters, digits, spaces, and - + ( ) . characters.`,
      { field },
    );
  }
  return trimmed;
}

export function validateCreatePaymentAccount(body: unknown): CreatePaymentAccountInput {
  if (!isRecord(body)) failValidation('Request body must be a JSON object.');

  if (typeof body.accountType !== 'string' || !PAYMENT_ACCOUNT_TYPES.has(body.accountType)) {
    failValidation('accountType must be "bank" or "ewallet".', { field: 'accountType' });
  }
  const accountType = body.accountType as PaymentAccountType;
  const providerName = parsePaymentAccountText(body.providerName, 'providerName', 1, 40);
  const accountNumber = parsePaymentAccountNumber(body.accountNumber, 'accountNumber');
  const accountHolder = parsePaymentAccountText(body.accountHolder, 'accountHolder', 1, 80);

  let notes = '';
  if (body.notes !== undefined) {
    notes = parsePaymentAccountText(body.notes, 'notes', 0, 120);
  }

  let isDefault = true;
  if (body.isDefault !== undefined) {
    if (typeof body.isDefault !== 'boolean') {
      failValidation('isDefault must be a boolean.', { field: 'isDefault' });
    }
    isDefault = body.isDefault;
  }

  let sortOrder: number | undefined;
  if (body.sortOrder !== undefined) {
    if (!isIntInRange(body.sortOrder, 0, 1_000_000)) {
      failValidation('sortOrder must be a non-negative integer.', { field: 'sortOrder' });
    }
    sortOrder = body.sortOrder;
  }

  return {
    accountType,
    providerName,
    accountNumber,
    accountHolder,
    notes,
    isDefault,
    ...(sortOrder !== undefined ? { sortOrder } : {}),
  };
}

export function validateUpdatePaymentAccount(body: unknown): UpdatePaymentAccountInput {
  if (!isRecord(body)) failValidation('Request body must be a JSON object.');
  const out: UpdatePaymentAccountInput = {};

  if (body.accountType !== undefined) {
    if (typeof body.accountType !== 'string' || !PAYMENT_ACCOUNT_TYPES.has(body.accountType)) {
      failValidation('accountType must be "bank" or "ewallet".', { field: 'accountType' });
    }
    out.accountType = body.accountType as PaymentAccountType;
  }
  if (body.providerName !== undefined) {
    out.providerName = parsePaymentAccountText(body.providerName, 'providerName', 1, 40);
  }
  if (body.accountNumber !== undefined) {
    out.accountNumber = parsePaymentAccountNumber(body.accountNumber, 'accountNumber');
  }
  if (body.accountHolder !== undefined) {
    out.accountHolder = parsePaymentAccountText(body.accountHolder, 'accountHolder', 1, 80);
  }
  if (body.notes !== undefined) {
    out.notes = parsePaymentAccountText(body.notes, 'notes', 0, 120);
  }
  if (body.isDefault !== undefined) {
    if (typeof body.isDefault !== 'boolean') {
      failValidation('isDefault must be a boolean.', { field: 'isDefault' });
    }
    out.isDefault = body.isDefault;
  }
  if (body.sortOrder !== undefined) {
    if (!isIntInRange(body.sortOrder, 0, 1_000_000)) {
      failValidation('sortOrder must be a non-negative integer.', { field: 'sortOrder' });
    }
    out.sortOrder = body.sortOrder;
  }

  if (Object.keys(out).length === 0) {
    failValidation('At least one field must be provided to update a payment account.');
  }

  return out;
}

export function validateSetSessionPaymentAccountsInput(
  body: unknown,
): SetSessionPaymentAccountsInput {
  if (!isRecord(body)) failValidation('Request body must be a JSON object.');
  if (!Array.isArray(body.accountIds)) {
    failValidation('accountIds must be an array of payment account IDs.', { field: 'accountIds' });
  }
  if (body.accountIds.length > 100) {
    failValidation(`accountIds must contain at most ${MAX_PAYMENT_ACCOUNTS} IDs.`, {
      field: 'accountIds',
    });
  }

  const seen = new Set<string>();
  const deduped: string[] = [];
  for (let i = 0; i < body.accountIds.length; i += 1) {
    const raw = body.accountIds[i];
    if (!isNonEmptyString(raw, 1, 128) || CONTROL_CHAR_RE.test(raw)) {
      failValidation(`accountIds[${i}] must be a non-empty string.`, {
        field: `accountIds[${i}]`,
      });
    }
    const id = raw.trim();
    if (!seen.has(id)) {
      seen.add(id);
      deduped.push(id);
    }
  }

  if (deduped.length > MAX_PAYMENT_ACCOUNTS) {
    failValidation(`At most ${MAX_PAYMENT_ACCOUNTS} payment accounts may be selected.`, {
      field: 'accountIds',
    });
  }

  return { accountIds: deduped };
}

/**
 * Pure deterministic integer cost-split calculation.
 * - totalCost = courtFee + (shuttlecockQty * shuttlecockUnitPrice) + extraFee
 * - Rounding unit: 500 for IDR, 1 for all other currencies
 * - Per-player share rounded UP to nearest roundingUnit using exact integer division.
 */
export function calculateExpenseSummary(
  config: {
    currency: string;
    courtFee: number;
    shuttlecockQty: number;
    shuttlecockUnitPrice: number;
    extraFee: number;
  },
  participants: Array<{ isExempt: boolean; isPaid: boolean }>,
): ExpenseSummaryDto {
  const currency = config.currency.toUpperCase();
  const shuttlecockCost = config.shuttlecockQty * config.shuttlecockUnitPrice;
  const totalCost = config.courtFee + shuttlecockCost + config.extraFee;

  let payingCount = 0;
  let exemptCount = 0;
  let paidCount = 0;

  for (const p of participants) {
    if (p.isExempt) {
      exemptCount += 1;
    } else {
      payingCount += 1;
      if (p.isPaid) {
        paidCount += 1;
      }
    }
  }

  const roundingUnit = currency === 'IDR' ? 500 : 1;
  let perPlayerShare = 0;
  let exactPerPlayerShare = 0;

  if (payingCount > 0 && totalCost > 0) {
    exactPerPlayerShare = totalCost / payingCount;
    const denominator = payingCount * roundingUnit;
    perPlayerShare = Math.floor((totalCost + denominator - 1) / denominator) * roundingUnit;
  }

  const collectedAmount = paidCount * perPlayerShare;
  const totalCollectible = payingCount * perPlayerShare;
  const remainingAmount = Math.max(0, totalCollectible - collectedAmount);

  return {
    currency,
    courtFee: config.courtFee,
    shuttlecockCost,
    extraFee: config.extraFee,
    totalCost,
    exactTotal: totalCost,
    payingCount,
    exemptCount,
    paidCount,
    perPlayerShare,
    exactPerPlayerShare,
    roundingUnit,
    collectedAmount,
    remainingAmount,
  };
}

// --- Versioned JSON Backup Validator (Schema Version 1) ---

function reqStr(obj: Record<string, unknown>, key: string, ctx: string, min = 1, max = 500): string {
  const v = obj[key];
  if (typeof v !== 'string') failBackup(`${ctx}.${key} must be a string.`);
  if (v.trim().length < min || v.length > max) {
    failBackup(`${ctx}.${key} length out of bounds.`);
  }
  return v;
}

function optStr(obj: Record<string, unknown>, key: string, ctx: string, max = 500): string | null {
  const v = obj[key];
  if (v === null || v === undefined) return null;
  if (typeof v !== 'string' || v.length > max) {
    failBackup(`${ctx}.${key} must be a string or null.`);
  }
  return v;
}

function reqInt(obj: Record<string, unknown>, key: string, ctx: string, min: number, max: number): number {
  const v = obj[key];
  if (!isIntInRange(v, min, max)) {
    failBackup(`${ctx}.${key} must be an integer between ${min} and ${max}.`);
  }
  return v;
}

function optInt(obj: Record<string, unknown>, key: string, ctx: string, min: number, max: number): number | null {
  const v = obj[key];
  if (v === null || v === undefined) return null;
  if (!isIntInRange(v, min, max)) {
    failBackup(`${ctx}.${key} must be null or an integer between ${min} and ${max}.`);
  }
  return v;
}

function reqBool01(obj: Record<string, unknown>, key: string, ctx: string): 0 | 1 {
  const v = obj[key];
  if (!isBool01(v)) {
    failBackup(`${ctx}.${key} must be 0 or 1.`);
  }
  return v;
}

function reqEnum<T extends string>(
  obj: Record<string, unknown>,
  key: string,
  ctx: string,
  allowed: Set<string>,
): T {
  const v = obj[key];
  if (typeof v !== 'string' || !allowed.has(v)) {
    failBackup(`${ctx}.${key} has an invalid enum value.`);
  }
  return v as T;
}

function optGender(obj: Record<string, unknown>, key: string, ctx: string): Gender | null {
  const v = obj[key];
  if (v === null || v === undefined) return null;
  if (typeof v !== 'string' || !GENDERS.has(v)) {
    failBackup(`${ctx}.${key} must be "M", "F", or null.`);
  }
  return v as Gender;
}

export function validateBackupEnvelope(raw: unknown): BackupEnvelopeV1 {
  if (!isRecord(raw)) failBackup('Backup payload must be a JSON object.');
  if (raw.schemaVersion !== 1) {
    failBackup('Unsupported backup schemaVersion; expected 1.', {
      schemaVersion: raw.schemaVersion,
    });
  }
  if (raw.app !== 'badminton-random-match' && raw.app !== 'courtmatch') {
    failBackup('Invalid backup app identifier.');
  }
  const appId = raw.app as 'courtmatch' | 'badminton-random-match';
  if (typeof raw.exportedAt !== 'string' || raw.exportedAt.trim().length === 0) {
    failBackup('Backup exportedAt must be a non-empty ISO timestamp string.');
  }
  if (!isRecord(raw.data)) {
    failBackup('Backup data must be an object containing all 9 tables.');
  }

  const requiredTables = [
    'clubs',
    'players',
    'sessions',
    'sessionPlayers',
    'rounds',
    'matches',
    'roundBenches',
    'sessionExpenses',
    'expenseParticipants',
  ] as const;

  for (const table of requiredTables) {
    if (!Array.isArray(raw.data[table])) {
      failBackup(`Backup data.${table} must be an array.`);
    }
  }

  // 1. clubs
  const clubIds = new Set<string>();
  const clubs: BackupClubRow[] = (raw.data.clubs as unknown[]).map((r, i) => {
    const ctx = `data.clubs[${i}]`;
    if (!isRecord(r)) failBackup(`${ctx} must be an object.`);
    const id = reqStr(r, 'id', ctx, 1, 128);
    if (clubIds.has(id)) failBackup(`Duplicate club id: ${id}`);
    clubIds.add(id);
    let default_sport: Sport = 'badminton';
    if (r.default_sport !== undefined) {
      if (!isSport(r.default_sport)) {
        failBackup(`${ctx}.default_sport must be "badminton" or "padel".`);
      }
      default_sport = r.default_sport;
    }
    return {
      id,
      name: reqStr(r, 'name', ctx, 1, 80),
      default_currency: reqStr(r, 'default_currency', ctx, 1, 8),
      default_sport,
      created_at: reqStr(r, 'created_at', ctx, 1, 64),
      updated_at: reqStr(r, 'updated_at', ctx, 1, 64),
    };
  });

  // 2. players
  const playerIds = new Set<string>();
  const players: BackupPlayerRow[] = (raw.data.players as unknown[]).map((r, i) => {
    const ctx = `data.players[${i}]`;
    if (!isRecord(r)) failBackup(`${ctx} must be an object.`);
    const id = reqStr(r, 'id', ctx, 1, 128);
    if (playerIds.has(id)) failBackup(`Duplicate player id: ${id}`);
    playerIds.add(id);
    const club_id = reqStr(r, 'club_id', ctx, 1, 128);
    if (!clubIds.has(club_id)) {
      failBackup(`${ctx}.club_id references unknown club: ${club_id}`);
    }
    return {
      id,
      club_id,
      name: reqStr(r, 'name', ctx, 1, 60),
      gender: optGender(r, 'gender', ctx),
      skill_level: reqInt(r, 'skill_level', ctx, 1, 5),
      is_archived: reqBool01(r, 'is_archived', ctx),
      created_at: reqStr(r, 'created_at', ctx, 1, 64),
      updated_at: reqStr(r, 'updated_at', ctx, 1, 64),
    };
  });

  // 3. sessions
  const sessionIds = new Set<string>();
  const sessionScoringMeta = new Map<
    string,
    { format: SessionFormat; scoringMode: ScoringMode; scoringConfig: ScoringConfig }
  >();
  const sessions: BackupSessionRow[] = (raw.data.sessions as unknown[]).map((r, i) => {
    const ctx = `data.sessions[${i}]`;
    if (!isRecord(r)) failBackup(`${ctx} must be an object.`);
    const id = reqStr(r, 'id', ctx, 1, 128);
    if (sessionIds.has(id)) failBackup(`Duplicate session id: ${id}`);
    sessionIds.add(id);
    const club_id = optStr(r, 'club_id', ctx, 128);
    if (club_id !== null && !clubIds.has(club_id)) {
      failBackup(`${ctx}.club_id references unknown club: ${club_id}`);
    }
    const format = reqEnum<SessionFormat>(r, 'format', ctx, FORMATS);
    const per_court_queue: 0 | 1 =
      r.per_court_queue === undefined ? 0 : reqBool01(r, 'per_court_queue', ctx);
    const payment_accounts_customized: 0 | 1 =
      r.payment_accounts_customized === undefined
        ? 0
        : reqBool01(r, 'payment_accounts_customized', ctx);

    let sport: Sport = 'badminton';
    if (r.sport !== undefined) {
      if (!isSport(r.sport)) {
        failBackup(`${ctx}.sport must be "badminton" or "padel".`);
      }
      sport = r.sport;
    }

    const rawScheduleMode = reqEnum<ScheduleMode>(r, 'schedule_mode', ctx, SCHEDULE_MODES);
    let schedule_mode: ScheduleMode = rawScheduleMode;
    let is_mexicano: 0 | 1 = r.is_mexicano === undefined ? 0 : reqBool01(r, 'is_mexicano', ctx);
    if (rawScheduleMode === 'mexicano') {
      schedule_mode = 'americano';
      is_mexicano = 1;
    }
    if (is_mexicano === 1) {
      if (schedule_mode !== 'americano') {
        failBackup(`${ctx}.is_mexicano requires schedule_mode "americano" or "mexicano".`);
      }
      if (format !== 'doubles') {
        failBackup(`${ctx} mexicano session requires doubles format.`);
      }
      if (per_court_queue === 1) {
        failBackup(`${ctx} mexicano session cannot enable per_court_queue.`);
      }
    }

    let scoring_mode: ScoringMode = 'badminton_rally';
    if (r.scoring_mode !== undefined) {
      if (!isScoringMode(r.scoring_mode)) {
        failBackup(`${ctx}.scoring_mode has an invalid value.`);
      }
      scoring_mode = r.scoring_mode;
    }
    try {
      validateScoringModeForSport(sport, scoring_mode, `${ctx}.scoring_mode`);
    } catch (err) {
      failBackup(err instanceof Error ? err.message : `${ctx} sport/scoring_mode mismatch.`);
    }

    let rawScoringConfigJson = '{}';
    if (r.scoring_config_json !== undefined) {
      if (typeof r.scoring_config_json !== 'string') {
        failBackup(`${ctx}.scoring_config_json must be a string.`);
      }
      rawScoringConfigJson = r.scoring_config_json;
    }

    let scoringConfig: ScoringConfig;
    let canonicalScoringConfigJson: string;
    try {
      const parsedCfg = parseStrictScoringConfigJson(
        scoring_mode,
        rawScoringConfigJson,
        `${ctx}.scoring_config_json`,
      );
      scoringConfig = parsedCfg.config;
      canonicalScoringConfigJson = parsedCfg.canonicalJson;
    } catch (err) {
      failBackup(err instanceof Error ? err.message : `${ctx}.scoring_config_json is invalid.`);
    }

    sessionScoringMeta.set(id, { format, scoringMode: scoring_mode, scoringConfig });

    return {
      id,
      club_id,
      title: reqStr(r, 'title', ctx, 1, 100),
      sport,
      status: reqEnum<SessionStatus>(r, 'status', ctx, SESSION_STATUSES),
      format,
      gender_rule: reqEnum<GenderRule>(r, 'gender_rule', ctx, GENDER_RULES),
      schedule_mode,
      is_mexicano,
      scoring_mode,
      scoring_config_json: canonicalScoringConfigJson,
      court_count: reqInt(r, 'court_count', ctx, 1, 6),
      target_score: reqInt(r, 'target_score', ctx, 1, 99),
      total_rounds: optInt(r, 'total_rounds', ctx, 1, 20),
      skill_balancing: reqBool01(r, 'skill_balancing', ctx),
      avoid_repeats: reqBool01(r, 'avoid_repeats', ctx),
      fair_bench_rotation: reqBool01(r, 'fair_bench_rotation', ctx),
      per_court_queue,
      payment_accounts_customized,
      started_at: reqStr(r, 'started_at', ctx, 1, 64),
      ended_at: optStr(r, 'ended_at', ctx, 64),
      created_at: reqStr(r, 'created_at', ctx, 1, 64),
      updated_at: reqStr(r, 'updated_at', ctx, 1, 64),
    };
  });

  // 4. sessionPlayers
  const spIds = new Set<string>();
  const spToSession = new Map<string, string>();
  const sessionPlayers: BackupSessionPlayerRow[] = (raw.data.sessionPlayers as unknown[]).map(
    (r, i) => {
      const ctx = `data.sessionPlayers[${i}]`;
      if (!isRecord(r)) failBackup(`${ctx} must be an object.`);
      const id = reqStr(r, 'id', ctx, 1, 128);
      if (spIds.has(id)) failBackup(`Duplicate session_player id: ${id}`);
      spIds.add(id);
      const session_id = reqStr(r, 'session_id', ctx, 1, 128);
      if (!sessionIds.has(session_id)) {
        failBackup(`${ctx}.session_id references unknown session: ${session_id}`);
      }
      spToSession.set(id, session_id);
      const player_id = optStr(r, 'player_id', ctx, 128);
      if (player_id !== null && !playerIds.has(player_id)) {
        failBackup(`${ctx}.player_id references unknown player: ${player_id}`);
      }
      return {
        id,
        session_id,
        player_id,
        display_name: reqStr(r, 'display_name', ctx, 1, 60),
        gender: optGender(r, 'gender', ctx),
        skill_level: reqInt(r, 'skill_level', ctx, 1, 5),
        status: reqEnum<SessionPlayerStatus>(r, 'status', ctx, SP_STATUSES),
        join_round: reqInt(r, 'join_round', ctx, 1, 10000),
        join_play_offset: reqInt(r, 'join_play_offset', ctx, 0, 10000),
        created_at: reqStr(r, 'created_at', ctx, 1, 64),
      };
    },
  );

  // 5. rounds
  const roundIds = new Set<string>();
  const roundToSession = new Map<string, string>();
  const sessionRoundUnique = new Set<string>();
  const rounds: BackupRoundRow[] = (raw.data.rounds as unknown[]).map((r, i) => {
    const ctx = `data.rounds[${i}]`;
    if (!isRecord(r)) failBackup(`${ctx} must be an object.`);
    const id = reqStr(r, 'id', ctx, 1, 128);
    if (roundIds.has(id)) failBackup(`Duplicate round id: ${id}`);
    roundIds.add(id);
    const session_id = reqStr(r, 'session_id', ctx, 1, 128);
    if (!sessionIds.has(session_id)) {
      failBackup(`${ctx}.session_id references unknown session: ${session_id}`);
    }
    const round_number = reqInt(r, 'round_number', ctx, 1, 10000);
    const uniqueKey = `${session_id}:${round_number}`;
    if (sessionRoundUnique.has(uniqueKey)) {
      failBackup(`Duplicate (session_id, round_number) in ${ctx}`);
    }
    sessionRoundUnique.add(uniqueKey);
    roundToSession.set(id, session_id);

    const warnings_json = reqStr(r, 'warnings_json', ctx, 2, 10000);
    try {
      const parsed = JSON.parse(warnings_json);
      if (!Array.isArray(parsed)) failBackup(`${ctx}.warnings_json must encode a JSON array.`);
    } catch {
      failBackup(`${ctx}.warnings_json must be valid JSON.`);
    }

    return {
      id,
      session_id,
      round_number,
      status: reqEnum<RoundStatus>(r, 'status', ctx, ROUND_STATUSES),
      reshuffle_nonce: reqInt(r, 'reshuffle_nonce', ctx, 0, 1000000),
      warnings_json,
      created_at: reqStr(r, 'created_at', ctx, 1, 64),
      updated_at: reqStr(r, 'updated_at', ctx, 1, 64),
    };
  });

  // 6. matches
  const matchIds = new Set<string>();
  const roundCourtUnique = new Set<string>();
  const matches: BackupMatchRow[] = (raw.data.matches as unknown[]).map((r, i) => {
    const ctx = `data.matches[${i}]`;
    if (!isRecord(r)) failBackup(`${ctx} must be an object.`);
    const id = reqStr(r, 'id', ctx, 1, 128);
    if (matchIds.has(id)) failBackup(`Duplicate match id: ${id}`);
    matchIds.add(id);
    const round_id = reqStr(r, 'round_id', ctx, 1, 128);
    if (!roundIds.has(round_id)) {
      failBackup(`${ctx}.round_id references unknown round: ${round_id}`);
    }
    const roundSessionId = roundToSession.get(round_id);
    const court_number = reqInt(r, 'court_number', ctx, 1, 6);
    const uniqueKey = `${round_id}:${court_number}`;
    if (roundCourtUnique.has(uniqueKey)) {
      failBackup(`Duplicate (round_id, court_number) in ${ctx}`);
    }
    roundCourtUnique.add(uniqueKey);

    const checkSpRef = (spId: string | null, field: string) => {
      if (spId === null) return;
      if (!spIds.has(spId)) {
        failBackup(`${ctx}.${field} references unknown session_player: ${spId}`);
      }
      if (spToSession.get(spId) !== roundSessionId) {
        failBackup(`${ctx}.${field} belongs to a different session than its round.`);
      }
    };

    const team_a_p1_id = reqStr(r, 'team_a_p1_id', ctx, 1, 128);
    const team_a_p2_id = optStr(r, 'team_a_p2_id', ctx, 128);
    const team_b_p1_id = reqStr(r, 'team_b_p1_id', ctx, 1, 128);
    const team_b_p2_id = optStr(r, 'team_b_p2_id', ctx, 128);
    checkSpRef(team_a_p1_id, 'team_a_p1_id');
    checkSpRef(team_a_p2_id, 'team_a_p2_id');
    checkSpRef(team_b_p1_id, 'team_b_p1_id');
    checkSpRef(team_b_p2_id, 'team_b_p2_id');

    let score_detail_json: string | null = null;
    if (r.score_detail_json !== undefined && r.score_detail_json !== null) {
      if (typeof r.score_detail_json !== 'string') {
        failBackup(`${ctx}.score_detail_json must be a string or null.`);
      }
      const maxDetailBytes = Math.max(MAX_SCORE_DETAIL_BYTES, MAX_BADMINTON_LIVE_JSON_BYTES);
      if (utf8ByteLength(r.score_detail_json) > maxDetailBytes) {
        failBackup(
          `${ctx}.score_detail_json exceeds maximum size of ${maxDetailBytes} bytes.`,
        );
      }
      const parentMeta = roundSessionId ? sessionScoringMeta.get(roundSessionId) : undefined;
      if (
        !parentMeta ||
        (parentMeta.scoringMode !== 'padel_tournament' &&
          parentMeta.scoringMode !== 'badminton_rally')
      ) {
        failBackup(
          `${ctx}.score_detail_json is only valid when parent session uses padel_tournament or badminton_rally scoring.`,
        );
      }
      let parsedDetail: unknown;
      try {
        parsedDetail = JSON.parse(r.score_detail_json);
      } catch {
        failBackup(`${ctx}.score_detail_json must be valid JSON.`);
      }
      try {
        if (parentMeta.scoringMode === 'padel_tournament') {
          const canonical = validateTournamentScoreDetail(
            parsedDetail,
            parentMeta.scoringConfig as PadelTournamentConfig,
          );
          score_detail_json = JSON.stringify(canonical);
        } else {
          const teamAIds = team_a_p2_id ? [team_a_p1_id, team_a_p2_id] : [team_a_p1_id];
          const teamBIds = team_b_p2_id ? [team_b_p1_id, team_b_p2_id] : [team_b_p1_id];
          const canonical = validateBadmintonLiveScoreDetail(parsedDetail, {
            format: parentMeta.format,
            teamA: teamAIds,
            teamB: teamBIds,
          });
          score_detail_json = JSON.stringify(canonical);
        }
      } catch (err) {
        failBackup(
          err instanceof Error ? err.message : `${ctx}.score_detail_json is invalid.`,
        );
      }
    }

    return {
      id,
      round_id,
      court_number,
      team_a_p1_id,
      team_a_p2_id,
      team_b_p1_id,
      team_b_p2_id,
      team_a_score: optInt(r, 'team_a_score', ctx, 0, 99),
      team_b_score: optInt(r, 'team_b_score', ctx, 0, 99),
      score_detail_json,
      status: reqEnum<MatchStatus>(r, 'status', ctx, MATCH_STATUSES),
      updated_at: reqStr(r, 'updated_at', ctx, 1, 64),
    };
  });

  // 7. roundBenches
  const benchPks = new Set<string>();
  const roundBenches: BackupRoundBenchRow[] = (raw.data.roundBenches as unknown[]).map((r, i) => {
    const ctx = `data.roundBenches[${i}]`;
    if (!isRecord(r)) failBackup(`${ctx} must be an object.`);
    const round_id = reqStr(r, 'round_id', ctx, 1, 128);
    const session_player_id = reqStr(r, 'session_player_id', ctx, 1, 128);
    if (!roundIds.has(round_id)) {
      failBackup(`${ctx}.round_id references unknown round: ${round_id}`);
    }
    if (!spIds.has(session_player_id)) {
      failBackup(`${ctx}.session_player_id references unknown session_player: ${session_player_id}`);
    }
    if (spToSession.get(session_player_id) !== roundToSession.get(round_id)) {
      failBackup(`${ctx} session_player belongs to a different session than round.`);
    }
    const pk = `${round_id}:${session_player_id}`;
    if (benchPks.has(pk)) failBackup(`Duplicate round_benches PK in ${ctx}`);
    benchPks.add(pk);
    return { round_id, session_player_id };
  });

  // 8. sessionExpenses
  const expenseIds = new Set<string>();
  const expenseSessions = new Set<string>();
  const expenseToSession = new Map<string, string>();
  const sessionExpenses: BackupSessionExpenseRow[] = (raw.data.sessionExpenses as unknown[]).map(
    (r, i) => {
      const ctx = `data.sessionExpenses[${i}]`;
      if (!isRecord(r)) failBackup(`${ctx} must be an object.`);
      const id = reqStr(r, 'id', ctx, 1, 128);
      if (expenseIds.has(id)) failBackup(`Duplicate session_expense id: ${id}`);
      expenseIds.add(id);
      const session_id = reqStr(r, 'session_id', ctx, 1, 128);
      if (!sessionIds.has(session_id)) {
        failBackup(`${ctx}.session_id references unknown session: ${session_id}`);
      }
      if (expenseSessions.has(session_id)) {
        failBackup(`Duplicate session_expenses.session_id: ${session_id}`);
      }
      expenseSessions.add(session_id);
      expenseToSession.set(id, session_id);
      const notes = r.notes;
      if (typeof notes !== 'string' || notes.length > 500) {
        failBackup(`${ctx}.notes must be a string up to 500 characters.`);
      }
      return {
        id,
        session_id,
        currency: reqStr(r, 'currency', ctx, 1, 8),
        court_fee: reqInt(r, 'court_fee', ctx, 0, 1_000_000_000),
        shuttlecock_mode: reqEnum<ShuttlecockMode>(r, 'shuttlecock_mode', ctx, SHUTTLECOCK_MODES),
        shuttlecock_qty: reqInt(r, 'shuttlecock_qty', ctx, 0, 10000),
        shuttlecock_unit_price: reqInt(r, 'shuttlecock_unit_price', ctx, 0, 1_000_000_000),
        extra_fee: reqInt(r, 'extra_fee', ctx, 0, 1_000_000_000),
        notes,
        updated_at: reqStr(r, 'updated_at', ctx, 1, 64),
      };
    },
  );

  // 9. expenseParticipants
  const epPks = new Set<string>();
  const expenseParticipants: BackupExpenseParticipantRow[] = (
    raw.data.expenseParticipants as unknown[]
  ).map((r, i) => {
    const ctx = `data.expenseParticipants[${i}]`;
    if (!isRecord(r)) failBackup(`${ctx} must be an object.`);
    const expense_id = reqStr(r, 'expense_id', ctx, 1, 128);
    const session_player_id = reqStr(r, 'session_player_id', ctx, 1, 128);
    if (!expenseIds.has(expense_id)) {
      failBackup(`${ctx}.expense_id references unknown session_expense: ${expense_id}`);
    }
    if (!spIds.has(session_player_id)) {
      failBackup(`${ctx}.session_player_id references unknown session_player: ${session_player_id}`);
    }
    if (spToSession.get(session_player_id) !== expenseToSession.get(expense_id)) {
      failBackup(`${ctx} session_player belongs to a different session than expense.`);
    }
    const pk = `${expense_id}:${session_player_id}`;
    if (epPks.has(pk)) failBackup(`Duplicate expense_participants PK in ${ctx}`);
    epPks.add(pk);
    return {
      expense_id,
      session_player_id,
      is_exempt: reqBool01(r, 'is_exempt', ctx),
      is_paid: reqBool01(r, 'is_paid', ctx),
      updated_at: reqStr(r, 'updated_at', ctx, 1, 64),
    };
  });

  // 10. paymentAccounts (optional for backward compatibility with older v1 backups)
  const paymentAccountIds = new Set<string>();
  let paymentAccounts: BackupPaymentAccountRow[] = [];
  if (raw.data.paymentAccounts !== undefined) {
    if (!Array.isArray(raw.data.paymentAccounts)) {
      failBackup('Backup data.paymentAccounts must be an array.');
    }
    if (raw.data.paymentAccounts.length > MAX_PAYMENT_ACCOUNTS) {
      failBackup(`Backup data.paymentAccounts exceeds maximum of ${MAX_PAYMENT_ACCOUNTS} accounts.`);
    }
    paymentAccounts = (raw.data.paymentAccounts as unknown[]).map((r, i) => {
      const ctx = `data.paymentAccounts[${i}]`;
      if (!isRecord(r)) failBackup(`${ctx} must be an object.`);
      const id = reqStr(r, 'id', ctx, 1, 128);
      if (CONTROL_CHAR_RE.test(id)) {
        failBackup(`${ctx}.id must not contain control characters.`);
      }
      if (paymentAccountIds.has(id)) failBackup(`Duplicate payment_account id: ${id}`);
      paymentAccountIds.add(id);

      const account_type = reqEnum<PaymentAccountType>(
        r,
        'account_type',
        ctx,
        PAYMENT_ACCOUNT_TYPES,
      );

      const rawProvider = reqStr(r, 'provider_name', ctx, 1, 40);
      if (CONTROL_CHAR_RE.test(rawProvider)) {
        failBackup(`${ctx}.provider_name must not contain control characters.`);
      }
      const provider_name = rawProvider.trim();
      if (provider_name.length < 1 || provider_name.length > 40) {
        failBackup(`${ctx}.provider_name length out of bounds.`);
      }

      const rawNumber = reqStr(r, 'account_number', ctx, 1, 40);
      if (CONTROL_CHAR_RE.test(rawNumber)) {
        failBackup(`${ctx}.account_number must not contain control characters.`);
      }
      const account_number = rawNumber.trim();
      if (
        account_number.length < 1 ||
        account_number.length > 40 ||
        !ACCOUNT_NUMBER_RE.test(account_number)
      ) {
        failBackup(`${ctx}.account_number contains invalid characters or length.`);
      }

      const rawHolder = reqStr(r, 'account_holder', ctx, 1, 80);
      if (CONTROL_CHAR_RE.test(rawHolder)) {
        failBackup(`${ctx}.account_holder must not contain control characters.`);
      }
      const account_holder = rawHolder.trim();
      if (account_holder.length < 1 || account_holder.length > 80) {
        failBackup(`${ctx}.account_holder length out of bounds.`);
      }

      const rawNotes = r.notes;
      if (typeof rawNotes !== 'string' || CONTROL_CHAR_RE.test(rawNotes)) {
        failBackup(`${ctx}.notes must be a string without control characters.`);
      }
      const notes = rawNotes.trim();
      if (notes.length > 120) {
        failBackup(`${ctx}.notes must be at most 120 characters.`);
      }

      return {
        id,
        account_type,
        provider_name,
        account_number,
        account_holder,
        notes,
        is_default: reqBool01(r, 'is_default', ctx),
        sort_order: reqInt(r, 'sort_order', ctx, 0, 1_000_000),
        created_at: reqStr(r, 'created_at', ctx, 1, 64),
        updated_at: reqStr(r, 'updated_at', ctx, 1, 64),
      };
    });
  }

  // 11. sessionPaymentAccounts (optional for backward compatibility with older v1 backups)
  const spaPks = new Set<string>();
  let sessionPaymentAccounts: BackupSessionPaymentAccountRow[] = [];
  if (raw.data.sessionPaymentAccounts !== undefined) {
    if (!Array.isArray(raw.data.sessionPaymentAccounts)) {
      failBackup('Backup data.sessionPaymentAccounts must be an array.');
    }
    sessionPaymentAccounts = (raw.data.sessionPaymentAccounts as unknown[]).map((r, i) => {
      const ctx = `data.sessionPaymentAccounts[${i}]`;
      if (!isRecord(r)) failBackup(`${ctx} must be an object.`);
      const session_id = reqStr(r, 'session_id', ctx, 1, 128);
      const payment_account_id = reqStr(r, 'payment_account_id', ctx, 1, 128);
      if (!sessionIds.has(session_id)) {
        failBackup(`${ctx}.session_id references unknown session: ${session_id}`);
      }
      if (!paymentAccountIds.has(payment_account_id)) {
        failBackup(
          `${ctx}.payment_account_id references unknown payment_account: ${payment_account_id}`,
        );
      }
      const pk = `${session_id}:${payment_account_id}`;
      if (spaPks.has(pk)) {
        failBackup(`Duplicate session_payment_accounts PK in ${ctx}`);
      }
      spaPks.add(pk);
      return {
        session_id,
        payment_account_id,
        sort_order: reqInt(r, 'sort_order', ctx, 0, 1_000_000),
        created_at: reqStr(r, 'created_at', ctx, 1, 64),
      };
    });
  }

  return {
    schemaVersion: 1,
    exportedAt: raw.exportedAt,
    app: appId,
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
