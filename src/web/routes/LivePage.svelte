<script lang="ts">
  import {
    AlertTriangle,
    ArrowRight,
    Check,
    ChevronDown,
    CircleCheck,
    Handshake,
    Info,
    Link2,
    Lock,
    Play,
    Receipt,
    Shuffle,
    TabletSmartphone,
    Users,
    X,
  } from 'lucide-svelte';
  import { api } from '$lib/api/client';
  import { i18n, t } from '$lib/i18n/index.svelte';
  import {
    formatTournamentSet,
    formatTournamentSetsLine,
    getTourneyFormatShortLabel,
  } from '$lib/scoring-display';
  import { app } from '$lib/stores/app.svelte';
  import { cn, copyTextToClipboard, formatTime, getSessionLeaderboardUrl } from '$lib/utils';
  import type { CourtQueueSlotDto, MatchDto, RoundDto, SessionPlayerDto } from '$shared/types';
  import ManagePlayersSheet from '$lib/components/ManagePlayersSheet.svelte';
  import ScoreEntrySheet from '$lib/components/ScoreEntrySheet.svelte';
  import UmpireControlSheet from '$lib/components/UmpireControlSheet.svelte';
  import Alert from '$lib/components/ui/Alert.svelte';
  import Badge from '$lib/components/ui/Badge.svelte';
  import Button from '$lib/components/ui/Button.svelte';
  import Card from '$lib/components/ui/Card.svelte';
  import ConfirmDialog from '$lib/components/ui/ConfirmDialog.svelte';

  let selectedRoundIndex = $state<number | null>(null);
  let swapSourceId = $state<string | null>(null);
  let swapSourceRoundId = $state<string | null>(null);
  let highlightPlayerId = $state<string | null>(null);
  let manualSwapsInRound = $state<Record<string, boolean>>({});
  let completedAccordionOpen = $state(false);

  let scoreMatch = $state<MatchDto | null>(null);
  let manageOpen = $state(false);
  let umpireOpen = $state(false);
  let reshuffleConfirmOpen = $state(false);
  let pendingReshuffleRoundId = $state<string | null>(null);
  let nextRoundWarnOpen = $state(false);
  let endSessionConfirmOpen = $state(false);
  let busy = $state(false);

  const snapshot = $derived(app.activeSnapshot);
  const isPerCourtQueue = $derived(Boolean(snapshot?.session.perCourtQueue));
  const isTourney = $derived(snapshot?.session.scoringMode === 'padel_tournament');
  const courtSlots = $derived<CourtQueueSlotDto[]>(snapshot?.courtSlots ?? []);
  const freeBench = $derived<string[]>(snapshot?.freeBench ?? []);
  const perCourtRequired = $derived(snapshot?.session.format === 'singles' ? 2 : 4);
  const anyPendingCourtSlot = $derived(courtSlots.some((s) => s.roundStatus === 'pending'));

  const courtQueueWarnings = $derived.by(() => {
    const list: RoundDto['warnings'] = [];
    for (const slot of courtSlots) {
      for (const w of slot.warnings) list.push(w);
    }
    return list;
  });

  const courtQueueWarningCourtsText = $derived.by(() => {
    if (courtQueueWarnings.length === 0) return '';
    return courtQueueWarnings.map((w) => t('live.court', { n: w.courtNumber })).join(', ');
  });

  const completedCourtMatches = $derived.by(() => {
    if (!snapshot || !snapshot.session.perCourtQueue) return [];
    const counts = new Map<number, number>();
    const items: {
      roundId: string;
      courtNumber: number;
      courtMatchNumber: number;
      match: MatchDto;
    }[] = [];
    for (const r of snapshot.rounds) {
      for (const m of r.matches) {
        const nextNum = (counts.get(m.courtNumber) ?? 0) + 1;
        counts.set(m.courtNumber, nextNum);
        if (r.status === 'completed' || m.status === 'completed') {
          items.push({
            roundId: r.id,
            courtNumber: m.courtNumber,
            courtMatchNumber: nextNum,
            match: m,
          });
        }
      }
    }
    return items.reverse();
  });

  const playersMap = $derived.by(() => {
    const map = new Map<string, SessionPlayerDto>();
    if (!snapshot) return map;
    for (const p of snapshot.players) map.set(p.id, p);
    return map;
  });

  const currentRound = $derived.by<RoundDto | null>(() => {
    if (!snapshot || snapshot.rounds.length === 0) return null;
    if (selectedRoundIndex !== null && snapshot.rounds[selectedRoundIndex]) {
      return snapshot.rounds[selectedRoundIndex];
    }
    // Default to first non-completed round, else latest round
    const inProgress = snapshot.rounds.find((r) => r.status !== 'completed');
    return inProgress ?? snapshot.rounds[snapshot.rounds.length - 1];
  });

  const canSwap = $derived(Boolean(app.isHost && currentRound && currentRound.status === 'pending'));

  const warningCourtsText = $derived.by(() => {
    if (!currentRound || currentRound.warnings.length === 0) return '';
    return currentRound.warnings
      .map((w) => t('live.court', { n: w.courtNumber }))
      .join(', ');
  });

  const fallbackCourtNumbers = $derived(
    new Set((currentRound?.warnings ?? []).map((w) => w.courtNumber)),
  );

  function playerName(id: string): string {
    return playersMap.get(id)?.displayName ?? '—';
  }

  async function handlePlayerTap(playerId: string) {
    if (!snapshot || !currentRound) return;

    // Read-only or started round: client-side player highlight
    if (!canSwap) {
      highlightPlayerId = highlightPlayerId === playerId ? null : playerId;
      return;
    }

    // Host 2-tap swap
    if (!swapSourceId) {
      swapSourceId = playerId;
      return;
    }

    if (swapSourceId === playerId) {
      swapSourceId = null;
      return;
    }

    const aId = swapSourceId;
    const bId = playerId;
    swapSourceId = null;
    busy = true;
    try {
      await api.swapPlayers(snapshot.session.id, currentRound.id, {
        playerAId: aId,
        playerBId: bId,
      });
      manualSwapsInRound = { ...manualSwapsInRound, [currentRound.id]: true };
      await app.refreshActiveSession(true);
      app.toast(
        t('live.swapped', { a: playerName(aId), b: playerName(bId) }),
        'success',
      );
    } catch (err) {
      app.handleError(err);
    } finally {
      busy = false;
    }
  }

  function clearSwap() {
    swapSourceId = null;
    swapSourceRoundId = null;
  }

  async function handleCourtQueuePlayerTap(
    playerId: string,
    targetRoundId: string | null,
    isPendingCourt: boolean,
  ) {
    if (!snapshot) return;

    // Non-host or non-pending court (when not tapping bench): highlight only
    if (!app.isHost) {
      highlightPlayerId = highlightPlayerId === playerId ? null : playerId;
      return;
    }

    // Tapping a waiting bench player
    if (targetRoundId === null) {
      if (!swapSourceId || !swapSourceRoundId) {
        highlightPlayerId = highlightPlayerId === playerId ? null : playerId;
        return;
      }
      const roundId = swapSourceRoundId;
      const aId = swapSourceId;
      clearSwap();
      busy = true;
      try {
        await api.swapPlayers(snapshot.session.id, roundId, {
          playerAId: aId,
          playerBId: playerId,
        });
        manualSwapsInRound = { ...manualSwapsInRound, [roundId]: true };
        await app.refreshActiveSession(true);
        app.toast(
          t('live.swapped', { a: playerName(aId), b: playerName(playerId) }),
          'success',
        );
      } catch (err) {
        app.handleError(err);
      } finally {
        busy = false;
      }
      return;
    }

    // Tapping a non-pending court player: highlight only
    if (!isPendingCourt) {
      if (!swapSourceId) {
        highlightPlayerId = highlightPlayerId === playerId ? null : playerId;
      }
      return;
    }

    // Tapping a pending court player
    if (!swapSourceId || swapSourceRoundId !== targetRoundId) {
      swapSourceId = playerId;
      swapSourceRoundId = targetRoundId;
      return;
    }

    if (swapSourceId === playerId) {
      clearSwap();
      return;
    }

    const roundId = targetRoundId;
    const aId = swapSourceId;
    clearSwap();
    busy = true;
    try {
      await api.swapPlayers(snapshot.session.id, roundId, {
        playerAId: aId,
        playerBId: playerId,
      });
      manualSwapsInRound = { ...manualSwapsInRound, [roundId]: true };
      await app.refreshActiveSession(true);
      app.toast(
        t('live.swapped', { a: playerName(aId), b: playerName(playerId) }),
        'success',
      );
    } catch (err) {
      app.handleError(err);
    } finally {
      busy = false;
    }
  }

  async function doReshuffle(targetRoundId?: string | null) {
    const roundId = targetRoundId ?? pendingReshuffleRoundId ?? currentRound?.id ?? null;
    if (!snapshot || !roundId || busy) return;
    reshuffleConfirmOpen = false;
    pendingReshuffleRoundId = null;
    clearSwap();
    busy = true;
    try {
      await api.reshuffleRound(snapshot.session.id, roundId);
      manualSwapsInRound = { ...manualSwapsInRound, [roundId]: false };
      await app.refreshActiveSession(true);
      app.toast(t('live.reshuffled'), 'success');
    } catch (err) {
      app.handleError(err);
    } finally {
      busy = false;
    }
  }

  function requestReshuffle(targetRoundId?: string | null) {
    const roundId = targetRoundId ?? currentRound?.id ?? null;
    if (!roundId) return;
    if (manualSwapsInRound[roundId]) {
      pendingReshuffleRoundId = roundId;
      reshuffleConfirmOpen = true;
    } else {
      void doReshuffle(roundId);
    }
  }

  async function startRound(targetRoundId?: string | null) {
    const roundId = targetRoundId ?? currentRound?.id ?? null;
    if (!snapshot || !roundId || busy) return;
    clearSwap();
    busy = true;
    try {
      await api.startRound(snapshot.session.id, roundId);
      await app.refreshActiveSession(true);
    } catch (err) {
      app.handleError(err);
    } finally {
      busy = false;
    }
  }

  async function generateNextCourtMatch(courtNumber: number) {
    if (!snapshot || busy) return;
    clearSwap();
    busy = true;
    try {
      await api.nextCourtMatch(snapshot.session.id, courtNumber);
      await app.refreshActiveSession(true);
    } catch (err) {
      app.handleError(err);
    } finally {
      busy = false;
    }
  }

  function requestNextRound() {
    if (!snapshot || !currentRound) return;
    const hasUnscored = currentRound.matches.some((m) => m.status !== 'completed');
    if (hasUnscored) {
      nextRoundWarnOpen = true;
    } else {
      void generateNextRound();
    }
  }

  const sessionMetaLine = $derived.by(() => {
    if (!snapshot) return '';
    const s = snapshot.session;
    const parts: string[] = [t(`sport.${s.sport ?? 'badminton'}`)];
    if (s.scoringMode === 'padel_tournament') {
      parts.push(t('setup.scoring_tournament'));
      const fmtShort = getTourneyFormatShortLabel(s);
      if (fmtShort) parts.push(fmtShort);
    } else if (s.perCourtQueue) {
      parts.push(t('mode.court_queue'));
      parts.push(t(`format.${s.format}`));
    } else if (s.scheduleMode === 'mexicano') {
      parts.push(t('mode.mexicano'));
    } else if (s.scheduleMode === 'americano') {
      parts.push(t('mode.americano'));
    } else {
      parts.push(t(`format.${s.format}`));
    }
    if (!isPerCourtQueue && currentRound) {
      parts.push(
        s.totalRounds
          ? t('live.round_of', { n: currentRound.roundNumber, total: s.totalRounds })
          : t('live.round', { n: currentRound.roundNumber }),
      );
    }
    return parts.join(' · ');
  });

  async function generateNextRound() {
    if (!snapshot || busy) return;
    nextRoundWarnOpen = false;
    swapSourceId = null;
    busy = true;
    try {
      const res = await api.generateRound(snapshot.session.id);
      selectedRoundIndex = null;
      await app.refreshActiveSession(true);
      if (snapshot.session.scheduleMode === 'mexicano' && res.round?.roundNumber) {
        app.toast(t('live.mexicano_toast', { n: res.round.roundNumber }), 'success');
      }
    } catch (err) {
      app.handleError(err);
    } finally {
      busy = false;
    }
  }

  async function copySessionLeaderboardLink() {
    if (!snapshot) return;
    const ok = await copyTextToClipboard(getSessionLeaderboardUrl(snapshot.session.id));
    if (ok) {
      app.toast(t('lb.session_link_copied'), 'success');
    } else {
      app.toast(t('err.generic'), 'error');
    }
  }

  async function endSession() {
    if (!snapshot || busy) return;
    endSessionConfirmOpen = false;
    busy = true;
    try {
      await api.updateSession(snapshot.session.id, { status: 'completed' });
      const endedId = snapshot.session.id;
      app.setActiveSnapshot(null);
      app.toast(t('live.session_ended'), 'success');
      app.navigate(`/history/${encodeURIComponent(endedId)}`);
    } catch (err) {
      app.handleError(err);
    } finally {
      busy = false;
    }
  }
</script>

<div class="space-y-4">
  {#if app.isStale && app.lastSyncedAt}
    <Alert variant="warning">
      <AlertTriangle size={18} class="mt-0.5 shrink-0" />
      <p>{t('net.stale', { time: formatTime(app.lastSyncedAt, i18n.locale) })}</p>
    </Alert>
  {/if}

  {#if app.activeLoading}
    <div class="space-y-3">
      <div class="h-16 animate-pulse rounded-lg bg-muted"></div>
      <div class="h-40 animate-pulse rounded-lg bg-muted"></div>
      <div class="h-40 animate-pulse rounded-lg bg-muted"></div>
    </div>
  {:else if !snapshot}
    <Card class="p-6 text-center">
      <h2 class="text-lg font-semibold text-foreground">{t('live.no_session')}</h2>
      <p class="mt-1.5 text-sm text-muted-foreground">{t('live.no_session_hint')}</p>
      {#if app.isHost}
        <div class="mt-5">
          <Button onclick={() => app.navigate('/players/new')}>
            {t('live.start_new')}
          </Button>
        </div>
      {/if}
    </Card>
  {:else}
    <!-- Session Header -->
    <div class="flex items-start justify-between gap-2">
      <div class="min-w-0">
        <h2 class="truncate text-2xl font-bold leading-tight tracking-tight text-foreground">
          {snapshot.session.title}
        </h2>
        <p class="mt-1 truncate text-xs text-muted-foreground">
          {sessionMetaLine}
        </p>
      </div>

      <div class="flex shrink-0 items-center gap-1.5">
        {#if app.isHost && snapshot.session.sport === 'badminton' && snapshot.session.status === 'active'}
          <Button
            variant="outline"
            size="sm"
            class="relative h-11 min-w-[44px] shrink-0 px-2.5 sm:px-3.5"
            aria-label={t('umpire.host_btn')}
            title={t('umpire.host_btn')}
            data-testid="host-umpire-btn"
            onclick={() => (umpireOpen = true)}
          >
            <TabletSmartphone size={16} strokeWidth={1.75} />
            <span class="hidden sm:inline">{t('umpire.host_btn')}</span>
            {#if snapshot.session.umpireEnabled}
              <span
                class="absolute right-1.5 top-1.5 h-1.5 w-1.5 rounded-full bg-[#B8E635] ring-1 ring-slate-900/20"
                aria-hidden="true"
                data-testid="umpire-active-dot"
              ></span>
            {/if}
          </Button>
        {/if}
        <Button
          variant="outline"
          size="sm"
          class="h-11 min-w-[44px] shrink-0 px-2.5 sm:px-3.5"
          aria-label={t('lb.copy_session_link')}
          title={t('lb.copy_session_link')}
          onclick={() => void copySessionLeaderboardLink()}
        >
          <Link2 size={16} strokeWidth={1.75} />
          <span class="hidden sm:inline">{t('lb.copy_session_link')}</span>
        </Button>
        <Button
          variant="outline"
          size="sm"
          class="h-11 min-w-[44px] shrink-0 px-2.5 sm:px-3.5"
          aria-label={t('live.cost')}
          title={t('live.cost')}
          onclick={() => app.navigate(`/cost/${encodeURIComponent(snapshot.session.id)}`)}
        >
          <Receipt size={16} strokeWidth={1.75} />
          <span class="hidden sm:inline">{t('live.cost')}</span>
        </Button>
      </div>
    </div>

    {#if !isPerCourtQueue && snapshot.session.scheduleMode === 'mexicano' && currentRound && currentRound.roundNumber >= 2}
      <p class="flex items-center gap-1.5 px-0.5 text-xs text-muted-foreground">
        <Info size={14} class="shrink-0 text-muted-foreground" aria-hidden="true" />
        <span>{t('live.mexicano_hint', { n: currentRound.roundNumber })}</span>
      </p>
    {/if}

    {#if isPerCourtQueue}
      <!-- PER-COURT QUEUE MODE -->
      <!-- Active Swap Banner -->
      {#if swapSourceId}
        <div class="flex items-center justify-between gap-2 rounded-md border border-primary-border bg-primary-soft px-3.5 py-2.5 text-sm font-medium text-primary-ink">
          <span>{t('live.swapping', { name: playerName(swapSourceId) })}</span>
          <button
            type="button"
            class="inline-flex min-h-[36px] items-center gap-1 rounded-sm px-2.5 text-xs font-semibold hover:bg-primary/10"
            onclick={clearSwap}
          >
            <X size={14} />
            <span>{t('common.cancel')}</span>
          </button>
        </div>
      {:else if app.isHost && anyPendingCourtSlot}
        <p class="text-xs text-muted-foreground">{t('live.swap_hint')}</p>
      {/if}

      <!-- Gender Fallback Banner (aggregated across active courts) -->
      {#if courtQueueWarnings.length > 0}
        <Alert variant="warning">
          <AlertTriangle size={18} class="mt-0.5 shrink-0" />
          <div>
            <p class="font-semibold">{t('warnings.gender_fallback_title')}</p>
            <p class="mt-0.5">
              {t(courtQueueWarnings[0].messageKey, { courts: courtQueueWarningCourtsText })}
            </p>
          </div>
        </Alert>
      {/if}

      <!-- Independent Court Cards Grid -->
      <div class="grid grid-cols-1 gap-3 md:grid-cols-2">
        {#each courtSlots as slot (slot.courtNumber)}
          {@const match = slot.match}
          {@const hasLiveTourney = Boolean(
            isTourney && match?.scoreDetail && !match.scoreDetail.isComplete && match.scoreDetail.currentGame,
          )}
          {@const isCompletedMatch = Boolean(match && match.status === 'completed')}
          {@const scored = Boolean(
            match && match.teamAScore !== null && match.teamBScore !== null && (isCompletedMatch || !isTourney),
          )}
          {@const isDraw = Boolean(match && scored && match.teamAScore === match.teamBScore)}
          {@const aWon = Boolean(match && scored && !isDraw && (match.teamAScore ?? 0) > (match.teamBScore ?? 0))}
          {@const bWon = Boolean(match && scored && !isDraw && (match.teamBScore ?? 0) > (match.teamAScore ?? 0))}
          {@const isPending = slot.roundStatus === 'pending' && !hasLiveTourney}
          {@const isPlaying = slot.roundStatus === 'in_progress' || hasLiveTourney}
          {@const isFinal = slot.roundStatus === 'completed'}
          {@const isLockedDuringSwap = Boolean(swapSourceId && isPlaying)}

          <Card class="overflow-hidden">
            <!-- Header -->
            <div class="flex h-11 items-center justify-between gap-2 border-b border-border px-3.5">
              <span class="truncate text-sm font-semibold text-foreground tabular-nums">
                {t('live.court', { n: slot.courtNumber })}
                {#if slot.courtMatchNumber > 0}
                  · {t('live.match_num', { n: slot.courtMatchNumber })}
                {/if}
              </span>

              {#if isLockedDuringSwap}
                <span class="inline-flex shrink-0 items-center gap-1 text-xs font-medium text-muted-foreground">
                  <Lock size={12} strokeWidth={2} />
                  <span>{t('live.swap_locked_court')}</span>
                </span>
              {:else if slot.warnings.length > 0}
                <span class="shrink-0 text-xs font-medium text-warning-foreground">
                  {t('warnings.open_court')}
                </span>
              {:else if isDraw}
                <Badge variant="secondary" class="shrink-0 gap-1">
                  <Handshake size={12} strokeWidth={2} />
                  <span>{t('live.draw')}</span>
                </Badge>
              {:else if isFinal}
                <span class="inline-flex shrink-0 items-center gap-1 text-xs font-semibold text-success-foreground">
                  <Check size={12} strokeWidth={2.5} />
                  <span>{t('live.status_done')}</span>
                </span>
              {:else if isPlaying}
                <span class="inline-flex shrink-0 items-center gap-1.5 text-xs font-semibold text-primary">
                  <span class="h-1.5 w-1.5 rounded-full bg-primary" aria-hidden="true"></span>
                  <span>{t('live.status_playing')}</span>
                </span>
              {:else}
                <span class="shrink-0 text-xs font-medium text-muted-foreground">
                  {t('live.status_pending')}
                </span>
              {/if}
            </div>

            {#if match}
              <!-- 3-Column Court-Line Match Body -->
              <div
                class={cn(
                  'grid grid-cols-[1fr_54px_1fr] items-stretch transition-opacity',
                  isLockedDuringSwap && 'pointer-events-none opacity-60',
                )}
              >
                <!-- Team A -->
                <div class="divide-y divide-border">
                  {#each match.teamA as pid (pid)}
                    {@const isSelected = swapSourceId === pid && swapSourceRoundId === slot.roundId}
                    {@const isHighlighted = highlightPlayerId === pid}
                    <button
                      type="button"
                      class={cn(
                        'flex min-h-[52px] w-full items-center justify-between gap-1.5 px-3 text-left text-[15px] font-semibold transition-colors',
                        isSelected
                          ? 'bg-primary-soft text-primary-ink ring-2 ring-inset ring-primary'
                          : isHighlighted
                            ? 'bg-primary-soft text-primary-ink'
                            : aWon
                              ? 'text-primary'
                              : 'text-foreground hover:bg-muted/50',
                      )}
                      onclick={() => void handleCourtQueuePlayerTap(pid, slot.roundId, isPending)}
                    >
                      <span class="truncate">{playerName(pid)}</span>
                      {#if isSelected}
                        <Check size={15} class="shrink-0 text-primary" />
                      {/if}
                    </button>
                  {/each}
                </div>

                <!-- Center Net Column -->
                <div class="flex flex-col items-center justify-center border-x border-border bg-background px-1">
                  {#if hasLiveTourney && match.scoreDetail?.currentGame}
                    {@const dA = match.scoreDetail.currentGame.displayA}
                    {@const dB = match.scoreDetail.currentGame.displayB}
                    <span
                      class={cn(
                        'font-extrabold tabular-nums text-foreground',
                        dA.length >= 2 ? 'text-2xl leading-7' : 'text-[28px] leading-8',
                      )}
                    >
                      {dA}
                    </span>
                    <span class="my-0.5 h-px w-5 bg-border" aria-hidden="true"></span>
                    <span
                      class={cn(
                        'font-extrabold tabular-nums text-foreground',
                        dB.length >= 2 ? 'text-2xl leading-7' : 'text-[28px] leading-8',
                      )}
                    >
                      {dB}
                    </span>
                  {:else if scored}
                    <span
                      class={cn(
                        'text-xl font-extrabold leading-tight tabular-nums',
                        isDraw ? 'text-foreground' : aWon ? 'text-primary' : 'text-muted-foreground',
                      )}
                    >
                      {match.teamAScore}
                    </span>
                    <span class="my-0.5 h-px w-5 bg-border" aria-hidden="true"></span>
                    <span
                      class={cn(
                        'text-xl font-extrabold leading-tight tabular-nums',
                        isDraw ? 'text-foreground' : bWon ? 'text-primary' : 'text-muted-foreground',
                      )}
                    >
                      {match.teamBScore}
                    </span>
                  {:else}
                    <span class="text-xs font-semibold text-muted-foreground">{t('live.vs')}</span>
                  {/if}
                </div>

                <!-- Team B -->
                <div class="divide-y divide-border">
                  {#each match.teamB as pid (pid)}
                    {@const isSelected = swapSourceId === pid && swapSourceRoundId === slot.roundId}
                    {@const isHighlighted = highlightPlayerId === pid}
                    <button
                      type="button"
                      class={cn(
                        'flex min-h-[52px] w-full items-center justify-end gap-1.5 px-3 text-right text-[15px] font-semibold transition-colors',
                        isSelected
                          ? 'bg-primary-soft text-primary-ink ring-2 ring-inset ring-primary'
                          : isHighlighted
                            ? 'bg-primary-soft text-primary-ink'
                            : bWon
                              ? 'text-primary'
                              : 'text-foreground hover:bg-muted/50',
                      )}
                      onclick={() => void handleCourtQueuePlayerTap(pid, slot.roundId, isPending)}
                    >
                      {#if isSelected}
                        <Check size={15} class="shrink-0 text-primary" />
                      {/if}
                      <span class="truncate">{playerName(pid)}</span>
                    </button>
                  {/each}
                </div>
              </div>

              {#if isTourney && match.scoreDetail && match.scoreDetail.sets.length > 0}
                <div class="flex flex-wrap items-center gap-x-2 border-t border-border px-3.5 py-2 text-xs font-medium text-muted-foreground tabular-nums">
                  {#each match.scoreDetail.sets as s, sIdx (s.setNumber)}
                    {@const chip = formatTournamentSet(s)}
                    {#if sIdx > 0}
                      <span aria-hidden="true">{' · '}</span>
                    {/if}
                    <span class={chip.isComplete ? 'font-semibold text-foreground' : ''}>
                      {chip.text}
                    </span>
                  {/each}
                </div>
              {/if}

              <!-- Independent Host Footer -->
              {#if app.isHost}
                <div class="border-t border-border bg-card px-3 py-2.5">
                  {#if isPending && slot.roundId}
                    <div class="grid grid-cols-2 gap-2">
                      <Button
                        variant="outline"
                        size="sm"
                        class="h-11 w-full"
                        disabled={busy}
                        onclick={() => requestReshuffle(slot.roundId)}
                      >
                        <Shuffle size={15} />
                        <span>{t('live.reshuffle')}</span>
                      </Button>
                      <Button
                        size="sm"
                        class="h-11 w-full"
                        disabled={busy}
                        onclick={() => void startRound(slot.roundId)}
                      >
                        <Play size={15} />
                        <span>{t('live.start_match')}</span>
                      </Button>
                    </div>
                  {:else if isPlaying}
                    <Button
                      size="sm"
                      class="h-11 w-full"
                      disabled={busy}
                      onclick={() => (scoreMatch = match)}
                    >
                      {t('live.enter_score')}
                    </Button>
                  {:else if isFinal}
                    {#if freeBench.length === 0 && slot.canGenerateNext}
                      <p class="mb-2 text-center text-xs text-muted-foreground">
                        {t('live.zero_bench_hint', { n: perCourtRequired })}
                      </p>
                    {:else if !slot.canGenerateNext}
                      <p class="mb-2 text-center text-xs font-medium text-warning-foreground">
                        {t('live.wait_court_hint')}
                      </p>
                    {/if}
                    <div class="grid grid-cols-2 gap-2">
                      <Button
                        variant="outline"
                        size="sm"
                        class="h-11 w-full"
                        disabled={busy}
                        onclick={() => (scoreMatch = match)}
                      >
                        {t('live.edit_score')}
                      </Button>
                      <Button
                        size="sm"
                        class="h-11 w-full"
                        disabled={busy}
                        onclick={() => void generateNextCourtMatch(slot.courtNumber)}
                      >
                        <span>{t('live.next_match')}</span>
                        <ArrowRight size={15} />
                      </Button>
                    </div>
                  {/if}
                </div>
              {/if}
            {:else if app.isHost}
              <div class="p-3.5 text-center">
                {#if !slot.canGenerateNext}
                  <p class="mb-2 text-xs font-medium text-warning-foreground">
                    {t('live.wait_court_hint')}
                  </p>
                {/if}
                <Button
                  size="sm"
                  class="h-11 w-full"
                  disabled={busy}
                  onclick={() => void generateNextCourtMatch(slot.courtNumber)}
                >
                  <span>{t('live.next_match')}</span>
                  <ArrowRight size={15} />
                </Button>
              </div>
            {/if}
          </Card>
        {/each}
      </div>

      <!-- Real-Time Waiting (Bench) Recessed Well -->
      <div class="rounded-xl bg-muted p-3.5">
        <div class="flex items-center justify-between">
          <h3 class="text-sm font-semibold text-foreground">
            {t('live.bench')} ({freeBench.length})
          </h3>
        </div>
        {#if freeBench.length === 0}
          <p class="mt-1.5 text-sm text-muted-foreground">{t('live.bench_empty')}</p>
        {:else}
          <div class="mt-2.5 flex flex-wrap gap-2">
            {#each freeBench as pid (pid)}
              {@const isHighlighted = highlightPlayerId === pid}
              <button
                type="button"
                class={cn(
                  'inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border px-3.5 text-sm font-semibold transition-colors',
                  swapSourceId && swapSourceRoundId
                    ? 'border-primary/40 bg-card text-foreground hover:border-primary hover:bg-primary-soft/60'
                    : isHighlighted
                      ? 'border-primary-border bg-primary-soft text-primary-ink'
                      : 'border-border bg-card text-foreground hover:bg-card/80',
                )}
                onclick={() => void handleCourtQueuePlayerTap(pid, null, false)}
              >
                <span>{playerName(pid)}</span>
              </button>
            {/each}
          </div>
        {/if}
      </div>

      <!-- Collapsible Completed Matches Accordion -->
      {#if completedCourtMatches.length > 0}
        <Card class="overflow-hidden">
          <button
            type="button"
            class="flex min-h-[48px] w-full items-center justify-between gap-2 px-4 py-3 text-left text-sm font-semibold text-foreground hover:bg-muted/40"
            aria-expanded={completedAccordionOpen}
            onclick={() => (completedAccordionOpen = !completedAccordionOpen)}
          >
            <span>{t('live.completed_matches', { n: completedCourtMatches.length })}</span>
            <ChevronDown
              size={18}
              class={cn(
                'shrink-0 text-muted-foreground transition-transform duration-150',
                completedAccordionOpen && 'rotate-180',
              )}
            />
          </button>

          {#if completedAccordionOpen}
            <div class="divide-y divide-border border-t border-border">
              {#each completedCourtMatches as item (item.match.id)}
                {@const scored = item.match.teamAScore !== null && item.match.teamBScore !== null}
                {@const isDraw = scored && item.match.teamAScore === item.match.teamBScore}
                {@const aWon = scored && !isDraw && (item.match.teamAScore ?? 0) > (item.match.teamBScore ?? 0)}
                {@const bWon = scored && !isDraw && (item.match.teamBScore ?? 0) > (item.match.teamAScore ?? 0)}
                {@const setsLine = isTourney ? formatTournamentSetsLine(item.match.scoreDetail) : ''}
                {#if app.isHost}
                  <button
                    type="button"
                    class="flex min-h-[56px] w-full flex-col gap-1 px-4 py-2.5 text-left transition-colors hover:bg-muted/40"
                    onclick={() => (scoreMatch = item.match)}
                  >
                    <div class="flex items-center justify-between gap-2">
                      <span class="text-xs font-semibold text-muted-foreground tabular-nums">
                        {t('live.court', { n: item.courtNumber })} · {t('live.match_num', { n: item.courtMatchNumber })}
                      </span>
                      {#if isDraw}
                        <Badge variant="secondary" class="gap-1">
                          <Handshake size={12} strokeWidth={2} />
                          <span>{t('live.draw')}</span>
                        </Badge>
                      {/if}
                    </div>
                    <div class="flex w-full items-center justify-between gap-2 text-sm">
                      <span class={cn('min-w-0 flex-1 truncate font-medium', aWon ? 'font-semibold text-primary' : 'text-foreground')}>
                        {item.match.teamA.map(playerName).join(' & ')}
                      </span>
                      <span class="shrink-0 rounded bg-muted px-2 py-0.5 text-xs font-bold tabular-nums">
                        {setsLine || (scored ? `${item.match.teamAScore}–${item.match.teamBScore}` : t('live.vs'))}
                      </span>
                      <span class={cn('min-w-0 flex-1 truncate text-right font-medium', bWon ? 'font-semibold text-primary' : 'text-foreground')}>
                        {item.match.teamB.map(playerName).join(' & ')}
                      </span>
                    </div>
                  </button>
                {:else}
                  <div class="flex min-h-[56px] flex-col gap-1 px-4 py-2.5">
                    <div class="flex items-center justify-between gap-2">
                      <span class="text-xs font-semibold text-muted-foreground tabular-nums">
                        {t('live.court', { n: item.courtNumber })} · {t('live.match_num', { n: item.courtMatchNumber })}
                      </span>
                      {#if isDraw}
                        <Badge variant="secondary" class="gap-1">
                          <Handshake size={12} strokeWidth={2} />
                          <span>{t('live.draw')}</span>
                        </Badge>
                      {/if}
                    </div>
                    <div class="flex w-full items-center justify-between gap-2 text-sm">
                      <span class={cn('min-w-0 flex-1 truncate font-medium', aWon ? 'font-semibold text-primary' : 'text-foreground')}>
                        {item.match.teamA.map(playerName).join(' & ')}
                      </span>
                      <span class="shrink-0 rounded bg-muted px-2 py-0.5 text-xs font-bold tabular-nums">
                        {setsLine || (scored ? `${item.match.teamAScore}–${item.match.teamBScore}` : t('live.vs'))}
                      </span>
                      <span class={cn('min-w-0 flex-1 truncate text-right font-medium', bWon ? 'font-semibold text-primary' : 'text-foreground')}>
                        {item.match.teamB.map(playerName).join(' & ')}
                      </span>
                    </div>
                  </div>
                {/if}
              {/each}
            </div>
          {/if}
        </Card>
      {/if}

      <!-- Bottom Session Controls (Host only) -->
      {#if app.isHost}
        <div class="grid grid-cols-2 gap-2.5 pt-1">
          <Button variant="outline" disabled={busy} onclick={() => (manageOpen = true)}>
            <Users size={17} />
            <span>{t('live.manage')}</span>
          </Button>
          <Button
            variant="outline"
            disabled={busy}
            class="border-danger-border/70 text-destructive hover:bg-danger-soft"
            onclick={() => (endSessionConfirmOpen = true)}
          >
            <CircleCheck size={17} />
            <span>{t('live.end_session')}</span>
          </Button>
        </div>
      {:else}
        <p class="pt-1 text-center text-xs text-muted-foreground">
          {t('common.updates_every')} · {t('live.highlight_hint')}
        </p>
      {/if}
    {:else}
      <!-- CLASSIC ROUND-BY-ROUND / FULL SCHEDULE / AMERICANO MODE -->
      <!-- Round selector strip if multiple rounds exist -->
      {#if snapshot.rounds.length > 1}
        <div class="flex items-center gap-1.5 overflow-x-auto pb-1">
          {#each snapshot.rounds as r, idx (r.id)}
            {@const isSelected = currentRound?.id === r.id}
            <button
              type="button"
              class={cn(
                'min-h-[40px] shrink-0 rounded-full border px-3.5 text-xs font-semibold transition-colors',
                isSelected
                  ? 'border-primary bg-primary text-primary-foreground'
                  : 'border-border bg-card text-muted-foreground hover:text-foreground',
              )}
              onclick={() => {
                selectedRoundIndex = idx;
                clearSwap();
              }}
            >
              {t('live.round', { n: r.roundNumber })}
            </button>
          {/each}
        </div>
      {/if}

      <!-- Active Swap Banner -->
      {#if swapSourceId}
        <div class="flex items-center justify-between gap-2 rounded-md border border-primary-border bg-primary-soft px-3.5 py-2.5 text-sm font-medium text-primary-ink">
          <span>{t('live.swapping', { name: playerName(swapSourceId) })}</span>
          <button
            type="button"
            class="inline-flex min-h-[36px] items-center gap-1 rounded-sm px-2.5 text-xs font-semibold hover:bg-primary/10"
            onclick={clearSwap}
          >
            <X size={14} />
            <span>{t('common.cancel')}</span>
          </button>
        </div>
      {:else if canSwap}
        <p class="text-xs text-muted-foreground">{t('live.swap_hint')}</p>
      {/if}

      <!-- Gender Fallback Banner -->
      {#if currentRound && currentRound.warnings.length > 0}
        <Alert variant="warning">
          <AlertTriangle size={18} class="mt-0.5 shrink-0" />
          <div>
            <p class="font-semibold">{t('warnings.gender_fallback_title')}</p>
            <p class="mt-0.5">
              {t(currentRound.warnings[0].messageKey, { courts: warningCourtsText })}
            </p>
          </div>
        </Alert>
      {/if}

      <!-- Court Cards Grid -->
      {#if currentRound}
        <div class="grid grid-cols-1 gap-3 md:grid-cols-2">
          {#each currentRound.matches as match (match.id)}
            {@const hasLiveTourney = Boolean(
              isTourney && match.scoreDetail && !match.scoreDetail.isComplete && match.scoreDetail.currentGame,
            )}
            {@const isCompletedMatch = match.status === 'completed'}
            {@const scored =
              match.teamAScore !== null && match.teamBScore !== null && (isCompletedMatch || !isTourney)}
            {@const isDraw = scored && match.teamAScore === match.teamBScore}
            {@const aWon = scored && !isDraw && (match.teamAScore ?? 0) > (match.teamBScore ?? 0)}
            {@const bWon = scored && !isDraw && (match.teamBScore ?? 0) > (match.teamAScore ?? 0)}
            {@const isFallback = fallbackCourtNumbers.has(match.courtNumber)}

            <Card class="overflow-hidden">
              <!-- Header -->
              <div class="flex h-10 items-center justify-between gap-2 border-b border-border px-3.5">
                <span class="text-sm font-semibold text-foreground">
                  {t('live.court', { n: match.courtNumber })}
                </span>
                {#if isFallback}
                  <span class="text-xs font-medium text-warning-foreground">
                    {t('warnings.open_court')}
                  </span>
                {:else if isDraw}
                  <Badge variant="secondary" class="gap-1">
                    <Handshake size={12} strokeWidth={2} />
                    <span>{t('live.draw')}</span>
                  </Badge>
                {:else if isCompletedMatch}
                  <span class="text-xs font-medium text-muted-foreground">
                    {t('live.status_done')}
                  </span>
                {:else if hasLiveTourney || currentRound.status === 'in_progress'}
                  <span class="inline-flex items-center gap-1.5 text-xs font-semibold text-primary">
                    <span class="h-1.5 w-1.5 rounded-full bg-primary" aria-hidden="true"></span>
                    <span>{t('live.status_playing')}</span>
                  </span>
                {:else}
                  <span class="text-xs font-medium text-muted-foreground">
                    {t('live.status_pending')}
                  </span>
                {/if}
              </div>

              <!-- 3-Column Court-Line Match Body -->
              <div class="grid grid-cols-[1fr_54px_1fr] items-stretch">
                <!-- Team A (left service box) -->
                <div class="divide-y divide-border">
                  {#each match.teamA as pid (pid)}
                    {@const isSelected = swapSourceId === pid}
                    {@const isHighlighted = highlightPlayerId === pid}
                    <button
                      type="button"
                      class={cn(
                        'flex min-h-[52px] w-full items-center justify-between gap-1.5 px-3 text-left text-[15px] font-semibold transition-colors',
                        isSelected
                          ? 'bg-primary-soft text-primary-ink ring-2 ring-inset ring-primary'
                          : isHighlighted
                            ? 'bg-primary-soft text-primary-ink'
                            : aWon
                              ? 'text-primary'
                              : 'text-foreground hover:bg-muted/50',
                      )}
                      onclick={() => void handlePlayerTap(pid)}
                    >
                      <span class="truncate">{playerName(pid)}</span>
                      {#if isSelected}
                        <Check size={15} class="shrink-0 text-primary" />
                      {/if}
                    </button>
                  {/each}
                </div>

                <!-- Center Net Column -->
                <div class="flex flex-col items-center justify-center border-x border-border bg-background px-1">
                  {#if hasLiveTourney && match.scoreDetail?.currentGame}
                    {@const dA = match.scoreDetail.currentGame.displayA}
                    {@const dB = match.scoreDetail.currentGame.displayB}
                    <span
                      class={cn(
                        'font-extrabold tabular-nums text-foreground',
                        dA.length >= 2 ? 'text-2xl leading-7' : 'text-[28px] leading-8',
                      )}
                    >
                      {dA}
                    </span>
                    <span class="my-0.5 h-px w-5 bg-border" aria-hidden="true"></span>
                    <span
                      class={cn(
                        'font-extrabold tabular-nums text-foreground',
                        dB.length >= 2 ? 'text-2xl leading-7' : 'text-[28px] leading-8',
                      )}
                    >
                      {dB}
                    </span>
                  {:else if scored}
                    <span
                      class={cn(
                        'text-xl font-extrabold leading-tight tabular-nums',
                        isDraw ? 'text-foreground' : aWon ? 'text-primary' : 'text-muted-foreground',
                      )}
                    >
                      {match.teamAScore}
                    </span>
                    <span class="my-0.5 h-px w-5 bg-border" aria-hidden="true"></span>
                    <span
                      class={cn(
                        'text-xl font-extrabold leading-tight tabular-nums',
                        isDraw ? 'text-foreground' : bWon ? 'text-primary' : 'text-muted-foreground',
                      )}
                    >
                      {match.teamBScore}
                    </span>
                  {:else}
                    <span class="text-xs font-semibold text-muted-foreground">{t('live.vs')}</span>
                  {/if}
                </div>

                <!-- Team B (right service box) -->
                <div class="divide-y divide-border">
                  {#each match.teamB as pid (pid)}
                    {@const isSelected = swapSourceId === pid}
                    {@const isHighlighted = highlightPlayerId === pid}
                    <button
                      type="button"
                      class={cn(
                        'flex min-h-[52px] w-full items-center justify-end gap-1.5 px-3 text-right text-[15px] font-semibold transition-colors',
                        isSelected
                          ? 'bg-primary-soft text-primary-ink ring-2 ring-inset ring-primary'
                          : isHighlighted
                            ? 'bg-primary-soft text-primary-ink'
                            : bWon
                              ? 'text-primary'
                              : 'text-foreground hover:bg-muted/50',
                      )}
                      onclick={() => void handlePlayerTap(pid)}
                    >
                      {#if isSelected}
                        <Check size={15} class="shrink-0 text-primary" />
                      {/if}
                      <span class="truncate">{playerName(pid)}</span>
                    </button>
                  {/each}
                </div>
              </div>

              {#if isTourney && match.scoreDetail && match.scoreDetail.sets.length > 0}
                <div class="flex flex-wrap items-center gap-x-2 border-t border-border px-3.5 py-2 text-xs font-medium text-muted-foreground tabular-nums">
                  {#each match.scoreDetail.sets as s, sIdx (s.setNumber)}
                    {@const chip = formatTournamentSet(s)}
                    {#if sIdx > 0}
                      <span aria-hidden="true">{' · '}</span>
                    {/if}
                    <span class={chip.isComplete ? 'font-semibold text-foreground' : ''}>
                      {chip.text}
                    </span>
                  {/each}
                </div>
              {/if}

              <!-- Host Score Footer -->
              {#if app.isHost}
                <div class="border-t border-border bg-card p-2">
                  <Button
                    variant="outline"
                    size="sm"
                    class="w-full"
                    onclick={() => (scoreMatch = match)}
                  >
                    {scored || hasLiveTourney ? t('live.edit_score') : t('live.enter_score')}
                  </Button>
                </div>
              {/if}
            </Card>
          {/each}
        </div>

        <!-- Bench Recessed Well -->
        <div class="rounded-lg bg-muted p-3.5">
          <div class="flex items-center justify-between">
            <h3 class="text-sm font-semibold text-foreground">
              {t('live.bench')} ({currentRound.bench.length})
            </h3>
          </div>
          {#if currentRound.bench.length === 0}
            <p class="mt-1.5 text-sm text-muted-foreground">{t('live.bench_empty')}</p>
          {:else}
            <div class="mt-2.5 flex flex-wrap gap-2">
              {#each currentRound.bench as pid (pid)}
                {@const isSelected = swapSourceId === pid}
                {@const isHighlighted = highlightPlayerId === pid}
                <button
                  type="button"
                  class={cn(
                    'inline-flex min-h-[44px] items-center gap-1.5 rounded-md border px-3.5 text-sm font-semibold transition-colors',
                    isSelected
                      ? 'border-primary bg-primary-soft text-primary-ink ring-2 ring-primary'
                      : isHighlighted
                        ? 'border-primary-border bg-primary-soft text-primary-ink'
                        : 'border-border bg-card text-foreground hover:bg-card/80',
                  )}
                  onclick={() => void handlePlayerTap(pid)}
                >
                  <span>{playerName(pid)}</span>
                  {#if isSelected}
                    <Check size={14} class="text-primary" />
                  {/if}
                </button>
              {/each}
            </div>
          {/if}
        </div>
      {/if}

      <!-- Host Action Bar -->
      {#if app.isHost && currentRound}
        <div class="space-y-2 pt-1">
          {#if currentRound.status === 'pending'}
            <div class="grid grid-cols-2 gap-2.5">
              <Button variant="outline" disabled={busy} onclick={() => requestReshuffle()}>
                <Shuffle size={17} />
                <span>{t('live.reshuffle')}</span>
              </Button>
              <Button disabled={busy} onclick={() => void startRound()}>
                <Play size={17} />
                <span>{t('live.start')}</span>
              </Button>
            </div>
          {:else}
            <div class="grid grid-cols-2 gap-2.5">
              <Button variant="outline" disabled={busy} onclick={() => (manageOpen = true)}>
                <Users size={17} />
                <span>{t('live.manage')}</span>
              </Button>
              <Button disabled={busy} onclick={requestNextRound}>
                <span>{t('live.next')}</span>
                <ArrowRight size={17} />
              </Button>
            </div>
          {/if}

          <div class="flex items-center justify-between gap-2 pt-1">
            {#if currentRound.status === 'pending'}
              <Button variant="ghost" size="sm" onclick={() => (manageOpen = true)}>
                <Users size={16} />
                <span>{t('live.manage')}</span>
              </Button>
            {:else}
              <div></div>
            {/if}
            <Button
              variant="ghost"
              size="sm"
              class="text-muted-foreground hover:text-destructive"
              onclick={() => (endSessionConfirmOpen = true)}
            >
              <CircleCheck size={16} />
              <span>{t('live.end_session')}</span>
            </Button>
          </div>
        </div>
      {:else if !app.isHost}
        <p class="pt-1 text-center text-xs text-muted-foreground">
          {t('common.updates_every')} · {t('live.highlight_hint')}
        </p>
      {/if}
    {/if}
  {/if}
</div>

{#if snapshot}
  <ScoreEntrySheet
    open={scoreMatch !== null}
    match={scoreMatch}
    {playersMap}
    sport={snapshot.session.sport ?? 'badminton'}
    scoringMode={snapshot.session.scoringMode ?? 'badminton_rally'}
    scoringConfig={snapshot.session.scoringConfig ?? {}}
    scheduleMode={snapshot.session.scheduleMode}
    targetScore={snapshot.session.targetScore}
    onClose={() => (scoreMatch = null)}
    onSaved={() => app.refreshActiveSession(true)}
  />

  <ManagePlayersSheet
    open={manageOpen}
    {snapshot}
    perCourtQueue={isPerCourtQueue}
    canRebuildCurrentRound={Boolean(!isPerCourtQueue && currentRound && currentRound.status === 'pending')}
    onClose={() => (manageOpen = false)}
    onChanged={() => app.refreshActiveSession(true)}
    onRebuildRound={async () => {
      manageOpen = false;
      await doReshuffle();
    }}
  />

  {#if app.isHost && snapshot.session.sport === 'badminton' && snapshot.session.status === 'active'}
    <UmpireControlSheet
      open={umpireOpen}
      session={snapshot.session}
      onClose={() => (umpireOpen = false)}
      onChanged={() => app.refreshActiveSession(true)}
    />
  {/if}
{/if}

<ConfirmDialog
  open={reshuffleConfirmOpen}
  title={t('live.reshuffle')}
  description={t('live.reshuffle_confirm')}
  confirmLabel={t('live.reshuffle')}
  {busy}
  onConfirm={() => void doReshuffle()}
  onCancel={() => {
    reshuffleConfirmOpen = false;
    pendingReshuffleRoundId = null;
  }}
/>

<ConfirmDialog
  open={nextRoundWarnOpen}
  title={t('live.next')}
  description={t('live.unscored_warn')}
  confirmLabel={t('live.next')}
  {busy}
  onConfirm={() => void generateNextRound()}
  onCancel={() => (nextRoundWarnOpen = false)}
/>

<ConfirmDialog
  open={endSessionConfirmOpen}
  title={t('live.end_session')}
  description={t('live.end_session_confirm')}
  confirmLabel={t('live.end_session')}
  {busy}
  onConfirm={() => void endSession()}
  onCancel={() => (endSessionConfirmOpen = false)}
/>
