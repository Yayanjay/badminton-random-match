import type { ScheduleMode, ScoringMode, SessionFormat, Sport } from '../types.js';

export const RECAP_CANVAS_WIDTH = 1080;
export const RECAP_CANVAS_HEIGHT = 1920; // Strictly 9:16 (Instagram Story / WhatsApp Status)

export type RecapOutcome = 'W' | 'L' | 'D';

export type RecapVibeKey =
  | 'mvp'
  | 'hot_streak'
  | 'clutch'
  | 'smash_machine'
  | 'iron_lung'
  | 'point_hunter'
  | 'cardio_enjoyer';

export type RecapStyleId = 'noir_volt' | 'blaze_heat' | 'aqua_glass' | 'broadcast_card';
export type RecapBackgroundMode = 'poster' | 'overlay';

export interface RecapMatchItem {
  matchNumber: number; // 1-based chronological index for this player
  roundNumber: number;
  courtNumber: number;
  outcome: RecapOutcome;
  pointsFor: number;
  pointsAgainst: number;
  margin: number; // pointsFor - pointsAgainst
  partnerId: string | null; // null in Singles
  setScoreLabel?: string; // Compact set score for Tournament Padel (e.g. '6-4' or '2-1')
}

export interface RecapPartnerHighlight {
  sessionPlayerId: string;
  displayName: string;
  games: number;
  wins: number;
  winRatePct: number; // integer 0..100
  pointDiff: number;
}

export interface RecapMatchHighlight {
  pointsFor: number;
  pointsAgainst: number;
  margin: number;
  roundNumber: number;
  courtNumber: number;
  scoreLabel?: string;
}

export interface PlayerSessionRecap {
  sessionPlayerId: string;
  displayName: string;
  rank: number | null; // 1..N standard competition ranking; null if 0 completed matches
  totalRankedPlayers: number;
  sessionTitle: string;
  sessionDateIso: string;
  durationMinutes: number | null;
  sport: Sport;
  scoringMode: ScoringMode;
  format: SessionFormat;
  scheduleMode: ScheduleMode;
  perCourtQueue: boolean;
  courtCount: number;

  // Hero stats
  gamesPlayed: number;
  wins: number;
  losses: number;
  draws: number;
  winRatePct: number; // integer 0..100
  pointsFor: number;
  pointsAgainst: number;
  pointDiff: number;
  avgPointsPerMatch: number; // 1-decimal rounded
  americanoPoints: number | null;

  // Tournament Padel metrics (present when scoringMode === 'padel_tournament')
  setsWon?: number;
  setsLost?: number;
  setDiff?: number;
  gamesWon?: number;
  gamesLost?: number;
  gameDiff?: number;

  // Form & Streaks
  matches: RecapMatchItem[];
  longestWinStreak: number;
  currentStreak: { type: RecapOutcome; count: number } | null;

  // Playful Highlights
  bestPartner: RecapPartnerHighlight | null;
  biggestWin: RecapMatchHighlight | null;
  clutchestWin: RecapMatchHighlight | null;
  vibeKey: RecapVibeKey | null; // null only when gamesPlayed === 0
}

export interface ShareCardOptions {
  style: RecapStyleId;
  background: RecapBackgroundMode;
  locale: 'id' | 'en';
}
