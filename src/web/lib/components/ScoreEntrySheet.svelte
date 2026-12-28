<script lang="ts">
  import { AlertTriangle, Handshake, Minus, Plus, Undo2 } from 'lucide-svelte';
  import { api } from '$lib/api/client';
  import { t } from '$lib/i18n/index.svelte';
  import { app } from '$lib/stores/app.svelte';
  import { formatTournamentSet } from '$lib/scoring-display';
  import { cn } from '$lib/utils';
  import {
    applyPoint,
    computeMatchOutcome,
    createInitialTournamentScore,
    parseQuickSetScores,
    undoPoint,
  } from '$shared/scoring/padel-tourney';
  import type {
    MatchDto,
    PadelSocialConfig,
    PadelTournamentConfig,
    QuickSetInput,
    ScheduleMode,
    ScoringConfig,
    ScoringMode,
    SessionPlayerDto,
    Sport,
    TournamentScoreDetail,
  } from '$shared/types';
  import Alert from './ui/Alert.svelte';
  import Badge from './ui/Badge.svelte';
  import Button from './ui/Button.svelte';
  import ConfirmDialog from './ui/ConfirmDialog.svelte';
  import Input from './ui/Input.svelte';
  import SegmentedControl from './ui/SegmentedControl.svelte';
  import Sheet from './ui/Sheet.svelte';
  import Switch from './ui/Switch.svelte';

  interface Props {
    open: boolean;
    match: MatchDto | null;
    playersMap: Map<string, SessionPlayerDto>;
    sport: Sport;
    scoringMode: ScoringMode;
    scoringConfig: ScoringConfig;
    scheduleMode: ScheduleMode;
    targetScore: number;
    onClose: () => void;
    onSaved: () => Promise<void>;
  }

  interface QuickSetDraft {
    gA: string;
    gB: string;
    tbA: string;
    tbB: string;
  }

  let {
    open,
    match,
    playersMap,
    sport: _sport,
    scoringMode,
    scoringConfig,
    scheduleMode,
    targetScore,
    onClose,
    onSaved,
  }: Props = $props();

  // Rally / Social Padel state
  let scoreA = $state(0);
  let scoreB = $state(0);
  let allowOverride = $state(false);
  let busy = $state(false);
  let validationError = $state<string | null>(null);

  // Tournament Padel state
  let tourneyTab = $state<'live' | 'quick'>('live');
  let liveState = $state<TournamentScoreDetail | null>(null);
  let savedLiveHistoryKey = $state('[]');
  let quickDrafts = $state<QuickSetDraft[]>([
    { gA: '', gB: '', tbA: '', tbB: '' },
    { gA: '', gB: '', tbA: '', tbB: '' },
    { gA: '', gB: '', tbA: '', tbB: '' },
  ]);
  let discardLiveConfirmOpen = $state(false);
  let discardProgressConfirmOpen = $state(false);

  const isTourney = $derived(scoringMode === 'padel_tournament');
  const isSocialPadel = $derived(scoringMode === 'padel_social');
  const isPointsSchedule = $derived(scheduleMode === 'americano' || scheduleMode === 'mexicano');

  const socialConfig = $derived<PadelSocialConfig>(
    isSocialPadel
      ? {
          allowDraws: (scoringConfig as PadelSocialConfig)?.allowDraws ?? true,
          autoComplement: (scoringConfig as PadelSocialConfig)?.autoComplement ?? true,
        }
      : { allowDraws: false, autoComplement: false },
  );

  const tourneyConfig = $derived<PadelTournamentConfig>(
    isTourney
      ? {
          matchFormat: (scoringConfig as PadelTournamentConfig)?.matchFormat ?? 'one_set',
          deuceRule: (scoringConfig as PadelTournamentConfig)?.deuceRule ?? 'golden_point',
          superTiebreakSet3:
            (scoringConfig as PadelTournamentConfig)?.superTiebreakSet3 ?? true,
        }
      : { matchFormat: 'one_set', deuceRule: 'golden_point', superTiebreakSet3: true },
  );

  const autoComplementActive = $derived(
    isPointsSchedule &&
      !allowOverride &&
      (scoringMode === 'badminton_rally' || socialConfig.autoComplement),
  );

  const allowDraws = $derived(
    isSocialPadel ? socialConfig.allowDraws : isPointsSchedule,
  );

  const presets = $derived.by(() => {
    if (isSocialPadel) {
      if (targetScore === 16) return [8, 10, 12, 14];
      if (targetScore === 21) return [11, 15, 18, 19];
      if (targetScore === 24) return [12, 15, 18, 21];
      if (targetScore === 32) return [16, 20, 24, 28];
      const raw = [
        Math.floor(targetScore * 0.5),
        Math.floor(targetScore * 0.625),
        Math.floor(targetScore * 0.75),
        Math.floor(targetScore * 0.875),
      ];
      return [...new Set(raw.map((n) => Math.max(0, Math.min(targetScore, n))))];
    }
    if (isPointsSchedule) {
      return [0, Math.floor(targetScore / 4), Math.floor(targetScore / 2), targetScore];
    }
    return [11, 15, 19, 21, 30];
  });

  const isRallyEqual = $derived(scoreA === scoreB);
  const isSocialDrawValid = $derived(
    !isTourney &&
      allowDraws &&
      isRallyEqual &&
      (!autoComplementActive || scoreA + scoreB === targetScore),
  );
  const rallySumMismatch = $derived(
    !isTourney && autoComplementActive && scoreA + scoreB !== targetScore,
  );
  const rallySaveDisabled = $derived(
    busy || rallySumMismatch || (!allowDraws && isRallyEqual),
  );

  // Tournament derived helpers
  const livePointCount = $derived(liveState?.pointHistory?.length ?? 0);
  const isLiveDirty = $derived(
    Boolean(liveState && JSON.stringify(liveState.pointHistory ?? []) !== savedLiveHistoryKey),
  );

  const tourneySubtitle = $derived.by(() => {
    const fmt =
      tourneyConfig.matchFormat === 'short_set'
        ? t('setup.format_short')
        : tourneyConfig.matchFormat === 'best_of_3'
          ? t('setup.format_bo3')
          : t('setup.format_one');
    const deuce =
      tourneyConfig.deuceRule === 'golden_point'
        ? t('setup.deuce_golden')
        : t('setup.deuce_advantage');
    return `${t('setup.scoring_tournament')} · ${fmt} · ${deuce}`;
  });

  const liveContextualHint = $derived.by(() => {
    if (!liveState || liveState.isComplete || !liveState.currentGame) return '';
    const g = liveState.currentGame;
    if (g.isSuperTiebreak) return t('score.super_tiebreak_hint', { n: 10 });
    if (g.isTiebreak) return t('score.tiebreak_hint', { n: 7 });
    if (g.pointsA >= 3 && g.pointsB >= 3) {
      return tourneyConfig.deuceRule === 'golden_point'
        ? t('score.golden_point_hint')
        : t('score.advantage_hint');
    }
    return '';
  });

  function blankDrafts(): QuickSetDraft[] {
    return [
      { gA: '', gB: '', tbA: '', tbB: '' },
      { gA: '', gB: '', tbA: '', tbB: '' },
      { gA: '', gB: '', tbA: '', tbB: '' },
    ];
  }

  function prefillDraftsFromDetail(detail: TournamentScoreDetail): QuickSetDraft[] {
    const next = blankDrafts();
    detail.sets.forEach((s, idx) => {
      if (idx > 2) return;
      if (s.isSuperTiebreak) {
        next[idx] = {
          gA: s.tiebreakA !== null ? String(s.tiebreakA) : '',
          gB: s.tiebreakB !== null ? String(s.tiebreakB) : '',
          tbA: '',
          tbB: '',
        };
      } else {
        next[idx] = {
          gA: String(s.gamesA),
          gB: String(s.gamesB),
          tbA: s.tiebreakA !== null ? String(s.tiebreakA) : '',
          tbB: s.tiebreakB !== null ? String(s.tiebreakB) : '',
        };
      }
    });
    return next;
  }

  function parseOptionalInt(raw: string): number | null {
    const trimmed = raw.trim();
    if (!trimmed) return null;
    if (!/^\d{1,2}$/.test(trimmed)) return NaN;
    return Number(trimmed);
  }

  function isStandardSetFinished(gA: number, gB: number, targetGames: number): 'A' | 'B' | null {
    if (!Number.isInteger(gA) || !Number.isInteger(gB) || gA < 0 || gB < 0 || gA > 7 || gB > 7) {
      return null;
    }
    const hi = Math.max(gA, gB);
    const lo = Math.min(gA, gB);
    const valid =
      (hi === targetGames && lo <= targetGames - 2) ||
      (hi === targetGames + 1 && lo === targetGames - 1) ||
      (hi === targetGames + 1 && lo === targetGames);
    if (!valid) return null;
    return gA > gB ? 'A' : 'B';
  }

  function needsTiebreakInput(draft: QuickSetDraft, targetGames: number): boolean {
    const a = parseOptionalInt(draft.gA);
    const b = parseOptionalInt(draft.gB);
    if (a === null || b === null || Number.isNaN(a) || Number.isNaN(b)) return false;
    return Math.max(a, b) === targetGames + 1 && Math.min(a, b) === targetGames;
  }

  const showSet3Row = $derived.by(() => {
    if (tourneyConfig.matchFormat !== 'best_of_3') return false;
    const s1A = parseOptionalInt(quickDrafts[0]?.gA ?? '');
    const s1B = parseOptionalInt(quickDrafts[0]?.gB ?? '');
    const s2A = parseOptionalInt(quickDrafts[1]?.gA ?? '');
    const s2B = parseOptionalInt(quickDrafts[1]?.gB ?? '');
    if (
      s1A === null ||
      s1B === null ||
      s2A === null ||
      s2B === null ||
      Number.isNaN(s1A) ||
      Number.isNaN(s1B) ||
      Number.isNaN(s2A) ||
      Number.isNaN(s2B)
    ) {
      return false;
    }
    const w1 = isStandardSetFinished(s1A, s1B, 6);
    const w2 = isStandardSetFinished(s2A, s2B, 6);
    return w1 !== null && w2 !== null && w1 !== w2;
  });

  const quickValidation = $derived.by<{
    valid: boolean;
    quickSets: QuickSetInput[] | null;
    detail: TournamentScoreDetail | null;
    rowErrors: [string, string, string];
  }>(() => {
    const rowErrors: [string, string, string] = ['', '', ''];
    if (!isTourney || tourneyTab !== 'quick') {
      return { valid: false, quickSets: null, detail: null, rowErrors };
    }

    const targetGames = tourneyConfig.matchFormat === 'short_set' ? 4 : 6;
    const activeRows =
      tourneyConfig.matchFormat === 'best_of_3' ? (showSet3Row ? 3 : 2) : 1;

    const inputs: QuickSetInput[] = [];
    let anyRowMissing = false;
    let anyRowInvalid = false;

    for (let i = 0; i < activeRows; i += 1) {
      const d = quickDrafts[i]!;
      const isSuperTbRow = i === 2 && tourneyConfig.superTiebreakSet3;
      const rawA = d.gA.trim();
      const rawB = d.gB.trim();

      if (!rawA && !rawB) {
        anyRowMissing = true;
        if (i === 1 && tourneyConfig.matchFormat === 'best_of_3' && quickDrafts[0]!.gA.trim() && quickDrafts[0]!.gB.trim()) {
          rowErrors[1] = t('score.quick_need_set2');
        }
        continue;
      }

      const numA = parseOptionalInt(rawA);
      const numB = parseOptionalInt(rawB);
      if (numA === null || numB === null || Number.isNaN(numA) || Number.isNaN(numB)) {
        rowErrors[i] = t('score.quick_invalid_set');
        anyRowInvalid = true;
        continue;
      }

      if (isSuperTbRow) {
        const hi = Math.max(numA, numB);
        const lo = Math.min(numA, numB);
        if (hi < 10 || hi - lo < 2) {
          rowErrors[i] = t('score.quick_invalid_set');
          anyRowInvalid = true;
          continue;
        }
        inputs.push({
          gamesA: numA > numB ? 1 : 0,
          gamesB: numB > numA ? 1 : 0,
          tiebreakA: numA,
          tiebreakB: numB,
          isSuperTiebreak: true,
        });
      } else {
        const w = isStandardSetFinished(numA, numB, targetGames);
        if (!w) {
          rowErrors[i] = t('score.quick_invalid_set');
          anyRowInvalid = true;
          continue;
        }
        const tbA = parseOptionalInt(d.tbA);
        const tbB = parseOptionalInt(d.tbB);
        const hasTb = d.tbA.trim().length > 0 || d.tbB.trim().length > 0;
        if (hasTb) {
          if (tbA === null || tbB === null || Number.isNaN(tbA) || Number.isNaN(tbB)) {
            rowErrors[i] = t('score.quick_invalid_set');
            anyRowInvalid = true;
            continue;
          }
          inputs.push({ gamesA: numA, gamesB: numB, tiebreakA: tbA, tiebreakB: tbB });
        } else {
          inputs.push({ gamesA: numA, gamesB: numB });
        }
      }
    }

    if (anyRowMissing || anyRowInvalid || inputs.length !== activeRows) {
      return { valid: false, quickSets: null, detail: null, rowErrors };
    }

    try {
      const detail = parseQuickSetScores(inputs, tourneyConfig);
      return { valid: true, quickSets: inputs, detail, rowErrors };
    } catch {
      rowErrors[activeRows - 1] = t('score.quick_invalid_set');
      return { valid: false, quickSets: null, detail: null, rowErrors };
    }
  });

  $effect(() => {
    if (open && match) {
      busy = false;
      validationError = null;
      discardLiveConfirmOpen = false;
      discardProgressConfirmOpen = false;

      if (isTourney) {
        if (match.scoreDetail?.entryMode === 'quick') {
          tourneyTab = 'quick';
          quickDrafts = prefillDraftsFromDetail(match.scoreDetail);
          liveState = createInitialTournamentScore(tourneyConfig);
          savedLiveHistoryKey = '[]';
        } else if (match.scoreDetail?.entryMode === 'live') {
          tourneyTab = 'live';
          liveState = structuredClone($state.snapshot(match.scoreDetail));
          savedLiveHistoryKey = JSON.stringify(match.scoreDetail.pointHistory ?? []);
          quickDrafts = blankDrafts();
        } else {
          tourneyTab = 'live';
          liveState = createInitialTournamentScore(tourneyConfig);
          savedLiveHistoryKey = '[]';
          quickDrafts = blankDrafts();
        }
      } else {
        scoreA = match.teamAScore ?? 0;
        scoreB = match.teamBScore ?? 0;
        allowOverride =
          isPointsSchedule &&
          match.teamAScore !== null &&
          match.teamBScore !== null &&
          match.teamAScore + match.teamBScore !== targetScore;
      }
    }
  });

  function teamNames(ids: string[]): string {
    return ids.map((id) => playersMap.get(id)?.displayName ?? '—').join(' & ');
  }

  function setTeamA(next: number) {
    const maxVal = autoComplementActive ? targetScore : 99;
    const clamped = Math.max(0, Math.min(maxVal, next));
    scoreA = clamped;
    if (autoComplementActive) {
      scoreB = Math.max(0, targetScore - clamped);
    }
    validationError = null;
  }

  function setTeamB(next: number) {
    const maxVal = autoComplementActive ? targetScore : 99;
    const clamped = Math.max(0, Math.min(maxVal, next));
    scoreB = clamped;
    if (autoComplementActive) {
      scoreA = Math.max(0, targetScore - clamped);
    }
    validationError = null;
  }

  async function saveRallyOrSocial() {
    if (!match || busy) return;
    if (autoComplementActive && scoreA + scoreB !== targetScore) {
      validationError = t('score.must_sum', { total: targetScore });
      return;
    }
    if (!allowDraws && scoreA === scoreB) {
      validationError = t('score.no_tie');
      return;
    }

    busy = true;
    validationError = null;
    try {
      await api.saveMatchScore(match.id, {
        teamAScore: scoreA,
        teamBScore: scoreB,
        allowAmericanoOverride: isPointsSchedule ? allowOverride : undefined,
      });
      await onSaved();
      app.toast(t('score.saved'), 'success');
      onClose();
    } catch (err) {
      app.handleError(err);
    } finally {
      busy = false;
    }
  }

  function handleTourneyTabSwitch(nextTab: 'live' | 'quick') {
    if (nextTab === tourneyTab) return;
    if (nextTab === 'quick') {
      if (livePointCount > 0) {
        discardLiveConfirmOpen = true;
        return;
      }
      quickDrafts = blankDrafts();
      tourneyTab = 'quick';
    } else {
      tourneyTab = 'live';
      if (match?.scoreDetail?.entryMode === 'live') {
        liveState = structuredClone($state.snapshot(match.scoreDetail));
        savedLiveHistoryKey = JSON.stringify(match.scoreDetail.pointHistory ?? []);
      } else {
        liveState = createInitialTournamentScore(tourneyConfig);
        savedLiveHistoryKey = '[]';
      }
    }
  }

  function confirmSwitchToFinal() {
    discardLiveConfirmOpen = false;
    quickDrafts = blankDrafts();
    tourneyTab = 'quick';
  }

  function requestClose() {
    if (busy) return;
    if (isTourney && tourneyTab === 'live' && isLiveDirty) {
      discardProgressConfirmOpen = true;
      return;
    }
    onClose();
  }

  function handleLivePoint(side: 'A' | 'B') {
    if (!liveState || liveState.isComplete || busy) return;
    const prev = liveState;
    const prevCompletedSets = prev.sets.filter((s) => s.isComplete).length;
    const prevActiveSet = prev.sets[prev.sets.length - 1];
    const prevGamesSum = prevActiveSet ? prevActiveSet.gamesA + prevActiveSet.gamesB : 0;

    try {
      const next = applyPoint(prev, tourneyConfig, side);
      liveState = next;

      const nextCompletedSets = next.sets.filter((s) => s.isComplete).length;
      if (nextCompletedSets > prevCompletedSets) {
        app.toast(
          t(side === 'A' ? 'score.set_a' : 'score.set_b', { n: nextCompletedSets }),
        );
      } else {
        const nextActiveSet = next.sets[prev.sets.length - 1];
        const nextGamesSum = nextActiveSet ? nextActiveSet.gamesA + nextActiveSet.gamesB : 0;
        if (nextGamesSum > prevGamesSum) {
          app.toast(t(side === 'A' ? 'score.game_a' : 'score.game_b'));
        }
      }
    } catch (err) {
      app.handleError(err);
    }
  }

  function handleUndoPoint() {
    if (!liveState || livePointCount === 0 || busy) return;
    liveState = undoPoint(liveState, tourneyConfig);
  }

  async function saveTourneyProgress() {
    if (!match || !liveState || liveState.isComplete || livePointCount === 0 || !isLiveDirty || busy) {
      return;
    }
    busy = true;
    try {
      await api.saveMatchScore(match.id, { scoreDetail: liveState });
      savedLiveHistoryKey = JSON.stringify(liveState.pointHistory ?? []);
      await onSaved();
      app.toast(t('score.progress_saved'), 'success');
    } catch (err) {
      app.handleError(err);
    } finally {
      busy = false;
    }
  }

  async function saveTourneyFinalLive() {
    if (!match || !liveState || !liveState.isComplete || busy) return;
    busy = true;
    try {
      await api.saveMatchScore(match.id, { scoreDetail: liveState });
      savedLiveHistoryKey = JSON.stringify(liveState.pointHistory ?? []);
      await onSaved();
      app.toast(t('score.saved'), 'success');
      onClose();
    } catch (err) {
      app.handleError(err);
    } finally {
      busy = false;
    }
  }

  async function saveTourneyQuick() {
    if (!match || !quickValidation.valid || !quickValidation.quickSets || busy) return;
    busy = true;
    try {
      await api.saveMatchScore(match.id, { quickSets: quickValidation.quickSets });
      await onSaved();
      app.toast(t('score.saved'), 'success');
      onClose();
    } catch (err) {
      app.handleError(err);
    } finally {
      busy = false;
    }
  }

  function formatOutcomeSummary(detail: TournamentScoreDetail): { team: string; score: string } {
    const out = computeMatchOutcome(detail, tourneyConfig);
    const team =
      out.winner === 'A'
        ? teamNames(match?.teamA ?? [])
        : teamNames(match?.teamB ?? []);
    return {
      team,
      score: `${out.summaryScoreA}-${out.summaryScoreB}`,
    };
  }
</script>

<Sheet
  {open}
  title={match ? `${t('live.court', { n: match.courtNumber })} · ${t('score.title')}` : t('score.title')}
  onClose={requestClose}
>
  {#if match}
    {#if isTourney}
      <div class="space-y-4">
        <p class="text-xs font-medium text-muted-foreground">{tourneySubtitle}</p>

        <SegmentedControl
          ariaLabel={t('score.title')}
          value={tourneyTab}
          options={[
            { value: 'live', label: t('score.mode_live') },
            { value: 'quick', label: t('score.mode_final') },
          ]}
          onchange={(v) => handleTourneyTabSwitch(v as 'live' | 'quick')}
        />

        {#if tourneyTab === 'live' && liveState}
          <!-- Sets Chip Strip -->
          <div class="flex flex-wrap items-center gap-2">
            {#each liveState.sets as s (s.setNumber)}
              {@const chip = formatTournamentSet(s)}
              <span
                class={cn(
                  'inline-flex min-h-[32px] items-center gap-1 rounded-md border px-2.5 text-xs font-semibold tabular-nums',
                  chip.isComplete
                    ? 'border-border bg-muted text-foreground'
                    : 'border-primary-border bg-primary-soft text-primary-ink',
                )}
              >
                <span>{t('score.set_n', { n: chip.setNumber })}: {chip.text}</span>
                {#if !chip.isComplete && !liveState.isComplete}
                  <span class="h-1.5 w-1.5 rounded-full bg-primary" aria-hidden="true"></span>
                {/if}
              </span>
            {/each}
          </div>

          <!-- Live Score Panels -->
          {#if liveState.isComplete}
            {@const summary = formatOutcomeSummary(liveState)}
            <div class="rounded-lg bg-muted p-4 text-center">
              <p class="text-base font-bold text-foreground">
                {t('score.result_win', { team: summary.team, score: summary.score })}
              </p>
              <p class="mt-1 text-xs font-medium text-muted-foreground tabular-nums">
                {liveState.sets.map((s) => formatTournamentSet(s).text).join(' · ')}
              </p>
            </div>
          {:else if liveState.currentGame}
            {@const dispA = liveState.currentGame.displayA}
            {@const dispB = liveState.currentGame.displayB}
            <div class="grid grid-cols-2 gap-3">
              <!-- Team A Panel -->
              <div class="flex flex-col items-center rounded-lg border border-border bg-background p-3">
                <span class="text-xs font-medium text-muted-foreground">{t('live.team_a')}</span>
                <p class="mt-1 line-clamp-2 min-h-[2.25rem] text-center text-xs font-semibold text-foreground">
                  {teamNames(match.teamA)}
                </p>
                <div
                  class={cn(
                    'my-3 font-extrabold leading-none text-foreground tabular-nums',
                    dispA.length >= 2 ? 'text-4xl' : 'text-[44px]',
                  )}
                >
                  {dispA}
                </div>
                <Button
                  class="h-14 w-full text-base font-semibold"
                  disabled={busy || liveState.isComplete}
                  onclick={() => handleLivePoint('A')}
                >
                  {t('score.point_a')}
                </Button>
              </div>

              <!-- Team B Panel -->
              <div class="flex flex-col items-center rounded-lg border border-border bg-background p-3">
                <span class="text-xs font-medium text-muted-foreground">{t('live.team_b')}</span>
                <p class="mt-1 line-clamp-2 min-h-[2.25rem] text-center text-xs font-semibold text-foreground">
                  {teamNames(match.teamB)}
                </p>
                <div
                  class={cn(
                    'my-3 font-extrabold leading-none text-foreground tabular-nums',
                    dispB.length >= 2 ? 'text-4xl' : 'text-[44px]',
                  )}
                >
                  {dispB}
                </div>
                <Button
                  class="h-14 w-full text-base font-semibold"
                  disabled={busy || liveState.isComplete}
                  onclick={() => handleLivePoint('B')}
                >
                  {t('score.point_b')}
                </Button>
              </div>
            </div>
          {/if}

          <!-- Undo + Contextual Hint -->
          <div class="flex flex-wrap items-center gap-3">
            <Button
              variant="outline"
              size="sm"
              class="min-h-[44px] shrink-0"
              aria-label={t('score.undo_aria')}
              disabled={busy || livePointCount === 0}
              onclick={handleUndoPoint}
            >
              <Undo2 size={16} strokeWidth={1.75} />
              <span>{t('score.undo')}</span>
            </Button>
            {#if liveContextualHint}
              <p class="min-w-0 flex-1 text-xs font-medium text-muted-foreground">
                {liveContextualHint}
              </p>
            {/if}
          </div>
        {:else}
          <!-- Final Score Quick Entry -->
          <div class="space-y-3">
            <div class="flex items-center justify-between gap-2 text-xs font-semibold text-muted-foreground">
              <span class="truncate">{teamNames(match.teamA)}</span>
              <span class="shrink-0">{t('live.vs')}</span>
              <span class="truncate text-right">{teamNames(match.teamB)}</span>
            </div>

            {#each [0, 1, 2] as idx (idx)}
              {@const visible =
                idx === 0 ||
                (idx === 1 && tourneyConfig.matchFormat === 'best_of_3') ||
                (idx === 2 && showSet3Row)}
              {#if visible}
                {@const isSuperTbRow = idx === 2 && tourneyConfig.superTiebreakSet3}
                {@const targetGames = tourneyConfig.matchFormat === 'short_set' ? 4 : 6}
                {@const showTbOptional = !isSuperTbRow && needsTiebreakInput(quickDrafts[idx]!, targetGames)}
                <div class="space-y-2 rounded-lg border border-border bg-background p-3">
                  <div class="flex items-center justify-between gap-3">
                    <span class="min-w-0 text-sm font-semibold text-foreground">
                      {isSuperTbRow ? t('score.set_3_super') : t('score.set_n', { n: idx + 1 })}
                    </span>
                    <div class="flex shrink-0 items-center gap-2">
                      <Input
                        type="text"
                        inputmode="numeric"
                        maxlength={2}
                        aria-label={`${t('score.set_n', { n: idx + 1 })} ${t('live.team_a')}`}
                        bind:value={quickDrafts[idx]!.gA}
                        class="h-12 w-[56px] px-1 text-center text-base font-bold tabular-nums"
                      />
                      <span class="text-sm font-bold text-muted-foreground">-</span>
                      <Input
                        type="text"
                        inputmode="numeric"
                        maxlength={2}
                        aria-label={`${t('score.set_n', { n: idx + 1 })} ${t('live.team_b')}`}
                        bind:value={quickDrafts[idx]!.gB}
                        class="h-12 w-[56px] px-1 text-center text-base font-bold tabular-nums"
                      />
                    </div>
                  </div>

                  {#if showTbOptional}
                    <div class="flex items-center justify-between gap-3 border-t border-border pt-2">
                      <span class="text-xs text-muted-foreground">
                        {t('score.tiebreak_optional')}
                      </span>
                      <div class="flex shrink-0 items-center gap-2">
                        <Input
                          type="text"
                          inputmode="numeric"
                          maxlength={2}
                          aria-label={`${t('score.set_n', { n: idx + 1 })} tiebreak A`}
                          bind:value={quickDrafts[idx]!.tbA}
                          class="h-11 w-[56px] px-1 text-center text-sm font-semibold tabular-nums"
                        />
                        <span class="text-xs font-bold text-muted-foreground">-</span>
                        <Input
                          type="text"
                          inputmode="numeric"
                          maxlength={2}
                          aria-label={`${t('score.set_n', { n: idx + 1 })} tiebreak B`}
                          bind:value={quickDrafts[idx]!.tbB}
                          class="h-11 w-[56px] px-1 text-center text-sm font-semibold tabular-nums"
                        />
                      </div>
                    </div>
                  {/if}

                  {#if quickValidation.rowErrors[idx]}
                    <p class="text-xs font-medium text-destructive" role="alert">
                      {quickValidation.rowErrors[idx]}
                    </p>
                  {/if}
                </div>
              {/if}
            {/each}

            <!-- Live Result Preview or Helper -->
            <div class="rounded-lg bg-muted px-3 py-2.5 text-xs text-muted-foreground">
              {#if quickValidation.valid && quickValidation.detail}
                {@const res = formatOutcomeSummary(quickValidation.detail)}
                <p class="text-sm font-semibold text-foreground">
                  {t('score.result_win', { team: res.team, score: res.score })}
                </p>
              {:else}
                <p>
                  {tourneyConfig.matchFormat === 'short_set'
                    ? t('score.quick_hint_short')
                    : t('score.quick_hint_one')}
                </p>
              {/if}
            </div>
          </div>
        {/if}
      </div>
    {:else}
      <!-- Badminton Rally & Social Padel -->
      <div class="space-y-5">
        {#if validationError}
          <Alert variant="destructive">
            <AlertTriangle size={18} class="mt-0.5 shrink-0" />
            <p>{validationError}</p>
          </Alert>
        {:else if !allowDraws && isRallyEqual && scoreA > 0}
          <Alert variant="destructive">
            <AlertTriangle size={18} class="mt-0.5 shrink-0" />
            <p>{t('score.no_tie')}</p>
          </Alert>
        {/if}

        <div class="grid grid-cols-2 gap-3">
          <!-- Team A -->
          <div class="flex flex-col items-center rounded-lg border border-border bg-background p-3">
            <span class="text-xs font-medium text-muted-foreground">{t('live.team_a')}</span>
            <p class="mt-1 line-clamp-2 min-h-[2.5rem] text-center text-sm font-semibold text-foreground">
              {teamNames(match.teamA)}
            </p>
            <div class="my-3 text-[44px] font-extrabold leading-none text-foreground tabular-nums">
              {scoreA}
            </div>
            <div class="flex items-center gap-2">
              <button
                type="button"
                aria-label="{t('live.team_a')} -1"
                class="flex h-[52px] w-[56px] items-center justify-center rounded-md border border-border bg-card text-foreground hover:bg-muted active:bg-primary-soft"
                onclick={() => setTeamA(scoreA - 1)}
              >
                <Minus size={20} strokeWidth={2} />
              </button>
              <button
                type="button"
                aria-label="{t('live.team_a')} +1"
                class="flex h-[52px] w-[56px] items-center justify-center rounded-md border border-primary bg-primary text-primary-foreground hover:bg-primary/90"
                onclick={() => setTeamA(scoreA + 1)}
              >
                <Plus size={20} strokeWidth={2} />
              </button>
            </div>
            <div class="mt-3 flex flex-wrap justify-center gap-1.5">
              {#each presets as preset (preset)}
                <button
                  type="button"
                  class="min-h-[36px] min-w-[38px] rounded-full border border-border bg-card px-2.5 text-xs font-semibold text-foreground tabular-nums hover:bg-muted"
                  onclick={() => setTeamA(preset)}
                >
                  {preset}
                </button>
              {/each}
            </div>
          </div>

          <!-- Team B -->
          <div class="flex flex-col items-center rounded-lg border border-border bg-background p-3">
            <span class="text-xs font-medium text-muted-foreground">{t('live.team_b')}</span>
            <p class="mt-1 line-clamp-2 min-h-[2.5rem] text-center text-sm font-semibold text-foreground">
              {teamNames(match.teamB)}
            </p>
            <div class="my-3 text-[44px] font-extrabold leading-none text-foreground tabular-nums">
              {scoreB}
            </div>
            <div class="flex items-center gap-2">
              <button
                type="button"
                aria-label="{t('live.team_b')} -1"
                class="flex h-[52px] w-[56px] items-center justify-center rounded-md border border-border bg-card text-foreground hover:bg-muted active:bg-primary-soft"
                onclick={() => setTeamB(scoreB - 1)}
              >
                <Minus size={20} strokeWidth={2} />
              </button>
              <button
                type="button"
                aria-label="{t('live.team_b')} +1"
                class="flex h-[52px] w-[56px] items-center justify-center rounded-md border border-primary bg-primary text-primary-foreground hover:bg-primary/90"
                onclick={() => setTeamB(scoreB + 1)}
              >
                <Plus size={20} strokeWidth={2} />
              </button>
            </div>
            <div class="mt-3 flex flex-wrap justify-center gap-1.5">
              {#each presets as preset (preset)}
                <button
                  type="button"
                  class="min-h-[36px] min-w-[38px] rounded-full border border-border bg-card px-2.5 text-xs font-semibold text-foreground tabular-nums hover:bg-muted"
                  onclick={() => setTeamB(preset)}
                >
                  {preset}
                </button>
              {/each}
            </div>
          </div>
        </div>

        {#if isSocialDrawValid}
          <div class="rounded-lg bg-muted p-3">
            <div class="flex items-center gap-2">
              <Badge variant="secondary" class="gap-1">
                <Handshake size={14} strokeWidth={2} />
                <span>{t('live.draw')}</span>
              </Badge>
              <span class="text-sm font-semibold text-foreground tabular-nums">
                {t('score.result_draw', { score: `${scoreA}–${scoreB}` })}
              </span>
            </div>
            <p class="mt-1 text-xs text-muted-foreground">{t('score.draw_hint')}</p>
          </div>
        {/if}

        {#if isPointsSchedule}
          <div class="space-y-1.5">
            <div class="flex min-h-12 items-center justify-between gap-3 rounded-md border border-border bg-card px-3.5 py-2">
              <div>
                <p class="text-sm font-medium text-foreground">{t('score.allow_override')}</p>
                <p class="text-xs text-muted-foreground">
                  {t('setup.target_americano')}: {targetScore}
                </p>
              </div>
              <Switch
                checked={allowOverride}
                label={t('score.allow_override')}
                onchange={(v) => {
                  allowOverride = v;
                  validationError = null;
                }}
              />
            </div>
            {#if autoComplementActive}
              <p class="text-xs text-muted-foreground">
                {t('score.auto_fill_hint', { total: targetScore })}
              </p>
            {/if}
            {#if rallySumMismatch}
              <p class="text-xs font-medium text-destructive">
                {t('score.must_sum', { total: targetScore })}
              </p>
            {/if}
          </div>
        {/if}
      </div>
    {/if}
  {/if}

  {#snippet footer()}
    {#if isTourney}
      {#if tourneyTab === 'live'}
        <div class="grid grid-cols-1 gap-2 min-[380px]:grid-cols-2">
          <Button
            variant="outline"
            class="h-12 w-full"
            disabled={busy ||
              !liveState ||
              liveState.isComplete ||
              livePointCount === 0 ||
              !isLiveDirty}
            onclick={() => void saveTourneyProgress()}
          >
            {t('score.save_progress')}
          </Button>
          <Button
            class="h-12 w-full"
            disabled={busy ||
              !liveState ||
              !liveState.isComplete ||
              (!isLiveDirty && match?.status === 'completed')}
            onclick={() => void saveTourneyFinalLive()}
          >
            {t('score.save_final')}
          </Button>
        </div>
      {:else}
        <Button
          class="h-12 w-full"
          disabled={busy || !quickValidation.valid}
          onclick={() => void saveTourneyQuick()}
        >
          {t('score.save_final')}
        </Button>
      {/if}
    {:else}
      <div class="flex items-center gap-2">
        <Button
          variant="ghost"
          size="sm"
          disabled={busy}
          onclick={() => {
            scoreA = 0;
            scoreB = 0;
            validationError = null;
          }}
        >
          {t('score.clear')}
        </Button>
        <Button class="flex-1" disabled={rallySaveDisabled} onclick={() => void saveRallyOrSocial()}>
          {t('score.save')}
        </Button>
      </div>
    {/if}
  {/snippet}
</Sheet>

<ConfirmDialog
  open={discardLiveConfirmOpen}
  title={t('score.discard_live_title')}
  description={t('score.discard_live_desc')}
  cancelLabel={t('score.keep_live')}
  confirmLabel={t('score.switch_final')}
  destructive
  onConfirm={confirmSwitchToFinal}
  onCancel={() => (discardLiveConfirmOpen = false)}
/>

<ConfirmDialog
  open={discardProgressConfirmOpen}
  title={t('score.discard_progress_title')}
  description={t('score.discard_progress_desc')}
  cancelLabel={t('score.keep_editing')}
  confirmLabel={t('score.discard')}
  destructive
  onConfirm={() => {
    discardProgressConfirmOpen = false;
    onClose();
  }}
  onCancel={() => (discardProgressConfirmOpen = false)}
/>
