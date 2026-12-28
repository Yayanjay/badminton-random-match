import {
  AppError,
  type BadmintonRallyConfig,
  type PadelDeuceRule,
  type PadelMatchFormat,
  type PadelSocialConfig,
  type PadelTournamentConfig,
  type ScheduleMode,
  type ScoringConfig,
  type ScoringMode,
  type SessionFormat,
  type Sport,
} from './types.js';

export interface SportConfig {
  id: Sport;
  defaultFormat: SessionFormat;
  defaultScheduleMode: ScheduleMode;
  allowedScheduleModes: readonly ScheduleMode[];
  defaultScoringMode: ScoringMode;
  allowedScoringModes: readonly ScoringMode[];
  defaultTargetScore: number;
  targetScorePresets: readonly number[];
  consumableUnitKey: string;
  consumablePackKey: string;
}

export const SPORTS: readonly Sport[] = ['badminton', 'padel'] as const;
export const SCORING_MODES: readonly ScoringMode[] = [
  'badminton_rally',
  'padel_social',
  'padel_tournament',
] as const;
export const PADEL_MATCH_FORMATS: readonly PadelMatchFormat[] = [
  'one_set',
  'short_set',
  'best_of_3',
] as const;
export const PADEL_DEUCE_RULES: readonly PadelDeuceRule[] = [
  'golden_point',
  'advantage',
] as const;

export const MAX_SCORING_CONFIG_BYTES = 512;

const SPORT_SET = new Set<string>(SPORTS);
const SCORING_MODE_SET = new Set<string>(SCORING_MODES);
const PADEL_MATCH_FORMAT_SET = new Set<string>(PADEL_MATCH_FORMATS);
const PADEL_DEUCE_RULE_SET = new Set<string>(PADEL_DEUCE_RULES);

export const FORBIDDEN_PROTO_KEYS = new Set<string>([
  '__proto__',
  'constructor',
  'prototype',
]);

const PADEL_SOCIAL_ALLOWED_KEYS = new Set<string>(['allowDraws', 'autoComplement']);
const PADEL_TOURNAMENT_ALLOWED_KEYS = new Set<string>([
  'matchFormat',
  'deuceRule',
  'superTiebreakSet3',
]);

export const SPORT_CONFIGS: Record<Sport, SportConfig> = {
  badminton: {
    id: 'badminton',
    defaultFormat: 'doubles',
    defaultScheduleMode: 'round_by_round',
    allowedScheduleModes: ['round_by_round', 'full_schedule', 'americano', 'mexicano'],
    defaultScoringMode: 'badminton_rally',
    allowedScoringModes: ['badminton_rally'],
    defaultTargetScore: 21,
    targetScorePresets: [15, 21, 30],
    consumableUnitKey: 'expense.shuttle_unit',
    consumablePackKey: 'expense.shuttle_tube',
  },
  padel: {
    id: 'padel',
    defaultFormat: 'doubles',
    defaultScheduleMode: 'americano',
    allowedScheduleModes: ['round_by_round', 'full_schedule', 'americano', 'mexicano'],
    defaultScoringMode: 'padel_social',
    allowedScoringModes: ['padel_social', 'padel_tournament'],
    defaultTargetScore: 24,
    targetScorePresets: [16, 21, 24, 32],
    consumableUnitKey: 'expense.padel_ball_unit',
    consumablePackKey: 'expense.padel_ball_can',
  },
};

export function utf8ByteLength(str: string): number {
  return new TextEncoder().encode(str).length;
}

export function isPlainObject(v: unknown): v is Record<string, unknown> {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) {
    return false;
  }
  const proto = Object.getPrototypeOf(v);
  return proto === Object.prototype || proto === null;
}

export function hasForbiddenProtoKey(obj: Record<string, unknown>): boolean {
  for (const key of Object.getOwnPropertyNames(obj)) {
    if (FORBIDDEN_PROTO_KEYS.has(key)) {
      return true;
    }
  }
  return false;
}

export function isSport(v: unknown): v is Sport {
  return typeof v === 'string' && SPORT_SET.has(v);
}

export function isScoringMode(v: unknown): v is ScoringMode {
  return typeof v === 'string' && SCORING_MODE_SET.has(v);
}

export function getSportConfig(sport: Sport): SportConfig {
  return SPORT_CONFIGS[sport];
}

export function validateSport(value: unknown, field = 'sport'): Sport {
  if (!isSport(value)) {
    throw new AppError(400, 'VALIDATION_ERROR', `${field} must be "badminton" or "padel".`, {
      field,
    });
  }
  return value;
}

export function validateScoringModeForSport(
  sport: Sport,
  scoringMode: unknown,
  field = 'scoringMode',
): ScoringMode {
  if (!isScoringMode(scoringMode)) {
    throw new AppError(
      400,
      'VALIDATION_ERROR',
      `${field} must be "badminton_rally", "padel_social", or "padel_tournament".`,
      { field },
    );
  }
  const allowed = SPORT_CONFIGS[sport].allowedScoringModes;
  if (!allowed.includes(scoringMode)) {
    throw new AppError(
      400,
      'VALIDATION_ERROR',
      `scoringMode "${scoringMode}" is not allowed for sport "${sport}".`,
      { field, sport, scoringMode },
    );
  }
  return scoringMode;
}

export function getDefaultScoringConfig(scoringMode: 'badminton_rally'): BadmintonRallyConfig;
export function getDefaultScoringConfig(scoringMode: 'padel_social'): PadelSocialConfig;
export function getDefaultScoringConfig(scoringMode: 'padel_tournament'): PadelTournamentConfig;
export function getDefaultScoringConfig(scoringMode: ScoringMode): ScoringConfig;
export function getDefaultScoringConfig(scoringMode: ScoringMode): ScoringConfig {
  switch (scoringMode) {
    case 'badminton_rally':
      return {};
    case 'padel_social':
      return {
        allowDraws: true,
        autoComplement: true,
      };
    case 'padel_tournament':
      return {
        matchFormat: 'one_set',
        deuceRule: 'golden_point',
        superTiebreakSet3: true,
      };
  }
}

export function validateScoringConfig(
  scoringMode: 'badminton_rally',
  raw: unknown,
  field?: string,
): BadmintonRallyConfig;
export function validateScoringConfig(
  scoringMode: 'padel_social',
  raw: unknown,
  field?: string,
): PadelSocialConfig;
export function validateScoringConfig(
  scoringMode: 'padel_tournament',
  raw: unknown,
  field?: string,
): PadelTournamentConfig;
export function validateScoringConfig(
  scoringMode: ScoringMode,
  raw: unknown,
  field?: string,
): ScoringConfig;
export function validateScoringConfig(
  scoringMode: ScoringMode,
  raw: unknown,
  field = 'scoringConfig',
): ScoringConfig {
  if (raw === undefined || raw === null) {
    return getDefaultScoringConfig(scoringMode);
  }

  if (!isPlainObject(raw)) {
    throw new AppError(400, 'VALIDATION_ERROR', `${field} must be a plain JSON object.`, {
      field,
    });
  }

  if (hasForbiddenProtoKey(raw)) {
    throw new AppError(
      400,
      'VALIDATION_ERROR',
      `${field} contains forbidden property name.`,
      { field },
    );
  }

  let rawSerialized: string;
  try {
    rawSerialized = JSON.stringify(raw);
  } catch {
    throw new AppError(400, 'VALIDATION_ERROR', `${field} must be serializable JSON.`, {
      field,
    });
  }
  if (utf8ByteLength(rawSerialized) > MAX_SCORING_CONFIG_BYTES) {
    throw new AppError(
      400,
      'VALIDATION_ERROR',
      `${field} exceeds maximum serialized size of ${MAX_SCORING_CONFIG_BYTES} bytes.`,
      { field, maxBytes: MAX_SCORING_CONFIG_BYTES },
    );
  }

  const keys = Object.getOwnPropertyNames(raw);

  if (scoringMode === 'badminton_rally') {
    if (keys.length > 0) {
      throw new AppError(
        400,
        'VALIDATION_ERROR',
        `Unknown key "${keys[0]}" in ${field} for badminton_rally.`,
        { field, key: keys[0] },
      );
    }
    return {};
  }

  if (scoringMode === 'padel_social') {
    for (const k of keys) {
      if (!PADEL_SOCIAL_ALLOWED_KEYS.has(k)) {
        throw new AppError(
          400,
          'VALIDATION_ERROR',
          `Unknown key "${k}" in ${field} for padel_social.`,
          { field, key: k },
        );
      }
    }
    const defaults = getDefaultScoringConfig('padel_social');
    let allowDraws = defaults.allowDraws;
    if (Object.prototype.hasOwnProperty.call(raw, 'allowDraws') && raw.allowDraws !== undefined) {
      if (typeof raw.allowDraws !== 'boolean') {
        throw new AppError(400, 'VALIDATION_ERROR', `${field}.allowDraws must be a boolean.`, {
          field: `${field}.allowDraws`,
        });
      }
      allowDraws = raw.allowDraws;
    }
    let autoComplement = defaults.autoComplement;
    if (
      Object.prototype.hasOwnProperty.call(raw, 'autoComplement') &&
      raw.autoComplement !== undefined
    ) {
      if (typeof raw.autoComplement !== 'boolean') {
        throw new AppError(
          400,
          'VALIDATION_ERROR',
          `${field}.autoComplement must be a boolean.`,
          { field: `${field}.autoComplement` },
        );
      }
      autoComplement = raw.autoComplement;
    }
    return { allowDraws, autoComplement };
  }

  // padel_tournament
  for (const k of keys) {
    if (!PADEL_TOURNAMENT_ALLOWED_KEYS.has(k)) {
      throw new AppError(
        400,
        'VALIDATION_ERROR',
        `Unknown key "${k}" in ${field} for padel_tournament.`,
        { field, key: k },
      );
    }
  }
  const defaults = getDefaultScoringConfig('padel_tournament');
  let matchFormat: PadelMatchFormat = defaults.matchFormat;
  if (Object.prototype.hasOwnProperty.call(raw, 'matchFormat') && raw.matchFormat !== undefined) {
    if (typeof raw.matchFormat !== 'string' || !PADEL_MATCH_FORMAT_SET.has(raw.matchFormat)) {
      throw new AppError(
        400,
        'VALIDATION_ERROR',
        `${field}.matchFormat must be "one_set", "short_set", or "best_of_3".`,
        { field: `${field}.matchFormat` },
      );
    }
    matchFormat = raw.matchFormat as PadelMatchFormat;
  }

  let deuceRule: PadelDeuceRule = defaults.deuceRule;
  if (Object.prototype.hasOwnProperty.call(raw, 'deuceRule') && raw.deuceRule !== undefined) {
    if (typeof raw.deuceRule !== 'string' || !PADEL_DEUCE_RULE_SET.has(raw.deuceRule)) {
      throw new AppError(
        400,
        'VALIDATION_ERROR',
        `${field}.deuceRule must be "golden_point" or "advantage".`,
        { field: `${field}.deuceRule` },
      );
    }
    deuceRule = raw.deuceRule as PadelDeuceRule;
  }

  let superTiebreakSet3 = defaults.superTiebreakSet3;
  if (
    Object.prototype.hasOwnProperty.call(raw, 'superTiebreakSet3') &&
    raw.superTiebreakSet3 !== undefined
  ) {
    if (typeof raw.superTiebreakSet3 !== 'boolean') {
      throw new AppError(
        400,
        'VALIDATION_ERROR',
        `${field}.superTiebreakSet3 must be a boolean.`,
        { field: `${field}.superTiebreakSet3` },
      );
    }
    superTiebreakSet3 = raw.superTiebreakSet3;
  }

  return {
    matchFormat,
    deuceRule,
    superTiebreakSet3,
  };
}

export function serializeScoringConfig(scoringMode: ScoringMode, config: unknown): string {
  const normalized = validateScoringConfig(scoringMode, config);
  const serialized = JSON.stringify(normalized);
  if (utf8ByteLength(serialized) > MAX_SCORING_CONFIG_BYTES) {
    throw new AppError(
      400,
      'VALIDATION_ERROR',
      `scoringConfig exceeds maximum serialized size of ${MAX_SCORING_CONFIG_BYTES} bytes.`,
      { field: 'scoringConfig', maxBytes: MAX_SCORING_CONFIG_BYTES },
    );
  }
  return serialized;
}

/**
 * Safe DB parser for scoring_config_json: always returns a normalized ScoringConfig,
 * falling back to defaults for legacy or empty rows.
 */
export function parseScoringConfigJson(
  scoringMode: ScoringMode,
  json: string | null | undefined,
): ScoringConfig {
  if (!json || json.trim() === '') {
    return getDefaultScoringConfig(scoringMode);
  }
  try {
    const parsed: unknown = JSON.parse(json);
    return validateScoringConfig(scoringMode, parsed);
  } catch {
    return getDefaultScoringConfig(scoringMode);
  }
}

/**
 * Strict parser for untrusted JSON strings (e.g. backup import):
 * checks size limit, JSON syntax, prototype keys, and allowlist schema.
 */
export function parseStrictScoringConfigJson(
  scoringMode: ScoringMode,
  json: string,
  field = 'scoring_config_json',
): { config: ScoringConfig; canonicalJson: string } {
  if (utf8ByteLength(json) > MAX_SCORING_CONFIG_BYTES) {
    throw new AppError(
      400,
      'VALIDATION_ERROR',
      `${field} exceeds maximum size of ${MAX_SCORING_CONFIG_BYTES} bytes.`,
      { field, maxBytes: MAX_SCORING_CONFIG_BYTES },
    );
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    throw new AppError(400, 'VALIDATION_ERROR', `${field} must be valid JSON.`, { field });
  }
  const config = validateScoringConfig(scoringMode, parsed, field);
  const canonicalJson = JSON.stringify(config);
  return { config, canonicalJson };
}

export function resolveSessionScoringForCreate(params: {
  sport?: unknown;
  defaultSport?: Sport;
  scoringMode?: unknown;
  scoringConfig?: unknown;
}): {
  sport: Sport;
  scoringMode: ScoringMode;
  scoringConfig: ScoringConfig;
  scoringConfigJson: string;
} {
  const sport =
    params.sport !== undefined
      ? validateSport(params.sport, 'sport')
      : (params.defaultSport ?? 'badminton');
  const sportConfig = getSportConfig(sport);
  const scoringMode =
    params.scoringMode !== undefined
      ? validateScoringModeForSport(sport, params.scoringMode, 'scoringMode')
      : sportConfig.defaultScoringMode;
  const scoringConfig = validateScoringConfig(scoringMode, params.scoringConfig, 'scoringConfig');
  const scoringConfigJson = JSON.stringify(scoringConfig);
  return { sport, scoringMode, scoringConfig, scoringConfigJson };
}
