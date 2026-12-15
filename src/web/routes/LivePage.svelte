<script lang="ts">
  import {
    AlertTriangle,
    ArrowRight,
    Check,
    CircleCheck,
    Play,
    Receipt,
    Shuffle,
    Users,
    X,
  } from 'lucide-svelte';
  import { api } from '$lib/api/client';
  import { i18n, t } from '$lib/i18n/index.svelte';
  import { app } from '$lib/stores/app.svelte';
  import { cn, formatTime } from '$lib/utils';
  import type { MatchDto, RoundDto, SessionPlayerDto } from '$shared/types';
  import ManagePlayersSheet from '$lib/components/ManagePlayersSheet.svelte';
  import ScoreEntrySheet from '$lib/components/ScoreEntrySheet.svelte';
  import Alert from '$lib/components/ui/Alert.svelte';
  import Button from '$lib/components/ui/Button.svelte';
  import Card from '$lib/components/ui/Card.svelte';
  import ConfirmDialog from '$lib/components/ui/ConfirmDialog.svelte';

  let selectedRoundIndex = $state<number | null>(null);
  let swapSourceId = $state<string | null>(null);
  let highlightPlayerId = $state<string | null>(null);
  let manualSwapsInRound = $state<Record<string, boolean>>({});

  let scoreMatch = $state<MatchDto | null>(null);
  let manageOpen = $state(false);
  let reshuffleConfirmOpen = $state(false);
  let nextRoundWarnOpen = $state(false);
  let endSessionConfirmOpen = $state(false);
  let busy = $state(false);

  const snapshot = $derived(app.activeSnapshot);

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

  async function doReshuffle() {
    if (!snapshot || !currentRound || busy) return;
    reshuffleConfirmOpen = false;
    swapSourceId = null;
    busy = true;
    try {
      await api.reshuffleRound(snapshot.session.id, currentRound.id);
      manualSwapsInRound = { ...manualSwapsInRound, [currentRound.id]: false };
      await app.refreshActiveSession(true);
      app.toast(t('live.reshuffled'), 'success');
    } catch (err) {
      app.handleError(err);
    } finally {
      busy = false;
    }
  }

  function requestReshuffle() {
    if (!currentRound) return;
    if (manualSwapsInRound[currentRound.id]) {
      reshuffleConfirmOpen = true;
    } else {
      void doReshuffle();
    }
  }

  async function startRound() {
    if (!snapshot || !currentRound || busy) return;
    swapSourceId = null;
    busy = true;
    try {
      await api.startRound(snapshot.session.id, currentRound.id);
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

  async function generateNextRound() {
    if (!snapshot || busy) return;
    nextRoundWarnOpen = false;
    swapSourceId = null;
    busy = true;
    try {
      await api.generateRound(snapshot.session.id);
      selectedRoundIndex = null;
      await app.refreshActiveSession(true);
    } catch (err) {
      app.handleError(err);
    } finally {
      busy = false;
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
    <div class="flex items-start justify-between gap-3">
      <div class="min-w-0">
        <h2 class="truncate text-2xl font-bold leading-tight tracking-tight text-foreground">
          {snapshot.session.title}
        </h2>
        <p class="mt-1 text-sm text-muted-foreground">
          {t(`format.${snapshot.session.format}`)} · {t(`rule.${snapshot.session.genderRule}`)} ·
          {snapshot.session.courtCount} {t('setup.courts').toLowerCase()}
          {#if currentRound}
            · {snapshot.session.totalRounds
              ? t('live.round_of', {
                  n: currentRound.roundNumber,
                  total: snapshot.session.totalRounds,
                })
              : t('live.round', { n: currentRound.roundNumber })}
          {/if}
        </p>
      </div>

      <Button
        variant="outline"
        size="sm"
        class="shrink-0"
        onclick={() => app.navigate(`/cost/${encodeURIComponent(snapshot.session.id)}`)}
      >
        <Receipt size={16} />
        <span class="hidden sm:inline">{t('live.cost')}</span>
      </Button>
    </div>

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
              swapSourceId = null;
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
          onclick={() => (swapSourceId = null)}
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
          {@const scored = match.teamAScore !== null && match.teamBScore !== null}
          {@const aWon = scored && (match.teamAScore ?? 0) > (match.teamBScore ?? 0)}
          {@const bWon = scored && (match.teamBScore ?? 0) > (match.teamAScore ?? 0)}
          {@const isFallback = fallbackCourtNumbers.has(match.courtNumber)}

          <Card class="overflow-hidden">
            <!-- Header -->
            <div class="flex h-10 items-center justify-between border-b border-border px-3.5">
              <span class="text-sm font-semibold text-foreground">
                {t('live.court', { n: match.courtNumber })}
              </span>
              <span class="text-xs font-medium text-muted-foreground">
                {#if isFallback}
                  {t('warnings.open_court')}
                {:else if match.status === 'completed'}
                  {t('live.status_done')}
                {:else if currentRound.status === 'in_progress'}
                  {t('live.status_playing')}
                {:else}
                  {t('live.status_pending')}
                {/if}
              </span>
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
                {#if scored}
                  <span
                    class={cn(
                      'text-xl font-extrabold leading-tight tabular-nums',
                      aWon ? 'text-primary' : 'text-muted-foreground',
                    )}
                  >
                    {match.teamAScore}
                  </span>
                  <span class="my-0.5 h-px w-5 bg-border" aria-hidden="true"></span>
                  <span
                    class={cn(
                      'text-xl font-extrabold leading-tight tabular-nums',
                      bWon ? 'text-primary' : 'text-muted-foreground',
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

            <!-- Host Score Footer -->
            {#if app.isHost}
              <div class="border-t border-border bg-card p-2">
                <Button
                  variant="outline"
                  size="sm"
                  class="w-full"
                  onclick={() => (scoreMatch = match)}
                >
                  {scored ? t('live.edit_score') : t('live.enter_score')}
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
            <Button variant="outline" disabled={busy} onclick={requestReshuffle}>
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
</div>

{#if snapshot}
  <ScoreEntrySheet
    open={scoreMatch !== null}
    match={scoreMatch}
    {playersMap}
    scheduleMode={snapshot.session.scheduleMode}
    targetScore={snapshot.session.targetScore}
    onClose={() => (scoreMatch = null)}
    onSaved={() => app.refreshActiveSession(true)}
  />

  <ManagePlayersSheet
    open={manageOpen}
    {snapshot}
    canRebuildCurrentRound={Boolean(currentRound && currentRound.status === 'pending')}
    onClose={() => (manageOpen = false)}
    onChanged={() => app.refreshActiveSession(true)}
    onRebuildRound={async () => {
      manageOpen = false;
      await doReshuffle();
    }}
  />
{/if}

<ConfirmDialog
  open={reshuffleConfirmOpen}
  title={t('live.reshuffle')}
  description={t('live.reshuffle_confirm')}
  confirmLabel={t('live.reshuffle')}
  {busy}
  onConfirm={() => void doReshuffle()}
  onCancel={() => (reshuffleConfirmOpen = false)}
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
