import type {
  PadelTournamentConfig,
  SessionDto,
  TournamentScoreDetail,
  TournamentSetScore,
} from '$shared/types';

export interface FormattedSetChip {
  setNumber: number;
  text: string;
  winner: 'A' | 'B' | null;
  isComplete: boolean;
}

export function formatTournamentSet(s: TournamentSetScore): FormattedSetChip {
  if (s.isSuperTiebreak && s.tiebreakA !== null && s.tiebreakB !== null) {
    return {
      setNumber: s.setNumber,
      text: `${s.tiebreakA}-${s.tiebreakB}`,
      winner: s.winner,
      isComplete: s.isComplete,
    };
  }
  if (s.tiebreakA !== null && s.tiebreakB !== null) {
    return {
      setNumber: s.setNumber,
      text: `${s.gamesA}-${s.gamesB} (${s.tiebreakA}-${s.tiebreakB})`,
      winner: s.winner,
      isComplete: s.isComplete,
    };
  }
  return {
    setNumber: s.setNumber,
    text: `${s.gamesA}-${s.gamesB}`,
    winner: s.winner,
    isComplete: s.isComplete,
  };
}

export function formatTournamentSetsLine(detail: TournamentScoreDetail | null): string {
  if (!detail || !Array.isArray(detail.sets) || detail.sets.length === 0) return '';
  return detail.sets.map((s) => formatTournamentSet(s).text).join(' · ');
}

export function getTourneyFormatShortLabel(
  session: Pick<SessionDto, 'scoringMode' | 'scoringConfig'>,
): string {
  if (session.scoringMode !== 'padel_tournament') return '';
  const cfg = session.scoringConfig as PadelTournamentConfig;
  if (cfg.matchFormat === 'short_set') return 'Short Set';
  if (cfg.matchFormat === 'best_of_3') return 'Best of 3';
  return '1 Set';
}
