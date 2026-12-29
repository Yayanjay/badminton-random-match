<script lang="ts">
  import { ArrowLeftRight, ArrowUpDown } from 'lucide-svelte';
  import { t } from '$lib/i18n/index.svelte';
  import { cn } from '$lib/utils';
  import type {
    BadmintonLiveState,
    BadmintonTeamSide,
    CourtScoreboardPlayerDto,
    MatchStatus,
    SessionFormat,
  } from '$shared/types';
  import ShuttlecockIcon from './ShuttlecockIcon.svelte';

  interface Props {
    interactive: boolean;
    portrait?: boolean;
    format: SessionFormat;
    matchStatus: MatchStatus;
    teamA: CourtScoreboardPlayerDto[];
    teamB: CourtScoreboardPlayerDto[];
    liveState: BadmintonLiveState;
    canAdjustInitial?: boolean;
    disabled?: boolean;
    onPoint?: (team: BadmintonTeamSide) => void;
    onSwapPartners?: (team: BadmintonTeamSide) => void;
    onToggleInitialServer?: () => void;
    onSwapSides?: () => void;
  }

  let {
    interactive,
    portrait = false,
    format,
    matchStatus,
    teamA,
    teamB,
    liveState,
    canAdjustInitial = false,
    disabled = false,
    onPoint,
    onSwapPartners,
    onToggleInitialServer,
    onSwapSides,
  }: Props = $props();

  let flashSide = $state<'left' | 'right' | null>(null);
  let popSide = $state<'left' | 'right' | null>(null);
  let lastTapMs: Record<BadmintonTeamSide, number> = { A: 0, B: 0 };
  let flashTimer: ReturnType<typeof setTimeout> | null = null;
  let popTimer: ReturnType<typeof setTimeout> | null = null;

  const isLive = $derived(matchStatus === 'pending');
  const isCompleted = $derived(matchStatus === 'completed');
  const canTap = $derived(interactive && isLive && !disabled);
  const showInitialControls = $derived(interactive && isLive && canAdjustInitial && !disabled);

  const playerNames = $derived.by(() => {
    const map = new Map<string, string>();
    for (const p of teamA) map.set(p.id, p.displayName);
    for (const p of teamB) map.set(p.id, p.displayName);
    return map;
  });

  const leftTeam = $derived(liveState.leftTeam);
  const rightTeam = $derived(liveState.rightTeam);

  const leftScore = $derived(leftTeam === 'A' ? liveState.scoreA : liveState.scoreB);
  const rightScore = $derived(rightTeam === 'A' ? liveState.scoreA : liveState.scoreB);

  const leftPositions = $derived(
    leftTeam === 'A' ? liveState.teamAPositions : liveState.teamBPositions,
  );
  const rightPositions = $derived(
    rightTeam === 'A' ? liveState.teamAPositions : liveState.teamBPositions,
  );

  const leftTeamNames = $derived(
    (leftTeam === 'A' ? teamA : teamB).map((p) => p.displayName).join(' & '),
  );
  const rightTeamNames = $derived(
    (rightTeam === 'A' ? teamA : teamB).map((p) => p.displayName).join(' & '),
  );

  const leftServing = $derived(isLive && liveState.servingTeam === leftTeam);
  const rightServing = $derived(isLive && liveState.servingTeam === rightTeam);

  const leftDimmed = $derived(isCompleted && leftScore < rightScore);
  const rightDimmed = $derived(isCompleted && rightScore < leftScore);

  function nameOf(playerId: string | null): string {
    if (!playerId) return '';
    return playerNames.get(playerId) ?? '';
  }

  function formatScore(score: number): string {
    return score < 10 ? `0${score}` : String(score);
  }

  function handleHalfTap(side: 'left' | 'right', team: BadmintonTeamSide) {
    if (!canTap || !onPoint) return;
    const now = Date.now();
    if (now - lastTapMs[team] < 180) {
      return;
    }
    lastTapMs[team] = now;

    flashSide = side;
    popSide = side;
    if (flashTimer) clearTimeout(flashTimer);
    if (popTimer) clearTimeout(popTimer);
    flashTimer = setTimeout(() => {
      flashSide = null;
    }, 180);
    popTimer = setTimeout(() => {
      popSide = null;
    }, 140);

    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      try {
        navigator.vibrate(12);
      } catch {
        // ignore vibration failures
      }
    }

    onPoint(team);
  }
</script>

{#snippet playerSlot(
  playerId: string | null,
  align: 'left' | 'right',
  boxLabel?: string,
)}
  {@const displayName = nameOf(playerId)}
  {@const isServer = Boolean(isLive && playerId && playerId === liveState.serverPlayerId)}
  {@const isReceiver = Boolean(isLive && playerId && playerId === liveState.receiverPlayerId)}

  <div
    class={cn(
      'flex min-w-0 items-center gap-2',
      align === 'right' ? 'justify-end text-right' : 'justify-start text-left',
    )}
    data-player-id={playerId ?? undefined}
    data-serving={isServer ? 'true' : undefined}
    data-receiving={isReceiver ? 'true' : undefined}
  >
    {#if displayName}
      {#if align === 'left'}
        {#if isServer}
          {#if showInitialControls && onToggleInitialServer}
            <button
              type="button"
              class="pointer-events-auto inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-full border border-[#B8E635]/60 bg-slate-950/35 text-[#B8E635] transition-colors hover:bg-slate-950/55"
              aria-label={t('umpire.switch_server')}
              title={t('umpire.switch_server')}
              data-testid="switch-initial-server"
              onclick={() => onToggleInitialServer?.()}
            >
              <ShuttlecockIcon size={22} />
            </button>
          {:else}
            <span
              class="inline-flex shrink-0 items-center justify-center text-[#B8E635]"
              aria-label={t('umpire.serving')}
              data-testid="server-indicator"
            >
              <ShuttlecockIcon size={22} />
            </span>
          {/if}
        {:else if isReceiver}
          <span
            class="inline-block h-2 w-2 shrink-0 rounded-full border-2 border-white/80"
            aria-hidden="true"
            data-testid="receiver-indicator"
          ></span>
        {/if}
      {/if}

      <div class="min-w-0">
        {#if boxLabel}
          <span class="block text-[10px] font-semibold uppercase tracking-wider text-white/65">
            {boxLabel}
          </span>
        {/if}
        <span
          class={cn(
            'block truncate leading-tight text-white',
            portrait
              ? 'max-w-[36vw] text-sm sm:text-base'
              : 'max-w-[36vw] text-base sm:text-lg md:text-xl',
            isServer ? 'font-bold opacity-100' : 'font-semibold opacity-90',
          )}
        >
          {displayName}
        </span>
      </div>

      {#if align === 'right'}
        {#if isServer}
          {#if showInitialControls && onToggleInitialServer}
            <button
              type="button"
              class="pointer-events-auto inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-full border border-[#B8E635]/60 bg-slate-950/35 text-[#B8E635] transition-colors hover:bg-slate-950/55"
              aria-label={t('umpire.switch_server')}
              title={t('umpire.switch_server')}
              data-testid="switch-initial-server"
              onclick={() => onToggleInitialServer?.()}
            >
              <ShuttlecockIcon size={22} />
            </button>
          {:else}
            <span
              class="inline-flex shrink-0 items-center justify-center text-[#B8E635]"
              aria-label={t('umpire.serving')}
              data-testid="server-indicator"
            >
              <ShuttlecockIcon size={22} />
            </span>
          {/if}
        {:else if isReceiver}
          <span
            class="inline-block h-2 w-2 shrink-0 rounded-full border-2 border-white/80"
            aria-hidden="true"
            data-testid="receiver-indicator"
          ></span>
        {/if}
      {/if}
    {/if}
  </div>
{/snippet}

<div
  class={cn(
    'relative flex h-full w-full flex-1 overflow-hidden select-none',
    portrait ? 'flex-col' : 'flex-row',
  )}
  style="touch-action: manipulation; user-select: none; -webkit-tap-highlight-color: transparent;"
>
  <!-- LEFT (or TOP in portrait) HALF: Deep Court Cobalt #1D4ED8 -->
  <div
    class={cn(
      'relative flex flex-1 overflow-hidden bg-[#1D4ED8] transition-opacity duration-200',
      leftDimmed && 'opacity-80',
    )}
    data-testid="court-half-left"
    data-team={leftTeam}
  >
    {#if leftServing}
      <div
        class="pointer-events-none absolute inset-x-0 top-0 z-20 h-[3px] bg-[#B8E635]"
        aria-hidden="true"
      ></div>
    {/if}

    {#if interactive}
      <button
        type="button"
        disabled={!canTap}
        aria-label={t('umpire.add_point_for', { team: leftTeamNames })}
        data-testid="tap-half-left"
        class="absolute inset-0 z-10 h-full w-full cursor-pointer bg-transparent transition-colors active:bg-[#1E40AF]/60 disabled:cursor-default"
        onclick={() => handleHalfTap('left', leftTeam)}
      ></button>
    {/if}

    {#if flashSide === 'left'}
      <div
        class="pointer-events-none absolute inset-0 z-10 bg-white/20 transition-opacity duration-150"
        aria-hidden="true"
      ></div>
    {/if}

    <!-- Subtle Court Markings (non-interactive) -->
    <div class="pointer-events-none absolute inset-0 z-10" aria-hidden="true">
      {#if portrait}
        <!-- Outer lines + vertical center service line -->
        <div class="absolute inset-3 rounded-sm border-[1.5px] border-white/20"></div>
        <div class="absolute inset-y-3 left-1/2 w-[1.5px] -translate-x-1/2 bg-white/20"></div>
      {:else}
        <!-- Outer boundary, horizontal center service line, short service line near net -->
        <div class="absolute inset-y-3 left-3 right-0 border-y-[1.5px] border-l-[1.5px] border-white/25"></div>
        <div class="absolute inset-x-3 top-1/2 h-[1.5px] -translate-y-1/2 bg-white/25"></div>
        <div class="absolute inset-y-3 right-[22%] w-[1.5px] bg-white/20"></div>
      {/if}
    </div>

    {#if portrait}
      <!-- Portrait Stacked Top Half -->
      <div class="pointer-events-none relative z-20 flex h-full w-full flex-col justify-between px-4 py-3">
        <div class="flex flex-1 items-center justify-center">
          <span
            data-testid="score-left"
            class={cn(
              'font-extrabold leading-none tracking-tight text-white tabular-nums transition-transform duration-150 [text-shadow:0_2px_12px_rgba(15,23,42,0.22)]',
              popSide === 'left' && 'scale-[1.04]',
            )}
            style="font-size: clamp(3.75rem, 13vh, 6rem);"
          >
            {formatScore(leftScore)}
          </span>
        </div>

        <div class="grid grid-cols-2 items-end gap-2">
          <div class="min-w-0" data-testid="box-left-top">
            {@render playerSlot(leftPositions.left, 'left', t('umpire.box_left'))}
          </div>
          <div class="flex min-w-0 items-end justify-end gap-1.5" data-testid="box-left-bottom">
            {@render playerSlot(leftPositions.right, 'right', t('umpire.box_right'))}
            {#if showInitialControls && format === 'doubles' && onSwapPartners}
              <button
                type="button"
                aria-label={t('umpire.swap_partners')}
                title={t('umpire.swap_partners')}
                data-testid="swap-partners-left"
                class="pointer-events-auto inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-full border border-white/25 bg-slate-950/35 text-white transition-colors hover:bg-slate-950/55"
                onclick={() => onSwapPartners?.(leftTeam)}
              >
                <ArrowUpDown size={18} strokeWidth={1.75} />
              </button>
            {/if}
          </div>
        </div>
      </div>
    {:else}
      <!-- Landscape Left Half: Top-Left = left box (odd), Bottom-Left = right box (even) -->
      <div class="pointer-events-none relative z-20 flex h-full w-full flex-col justify-between px-5 py-4 sm:px-7 sm:py-5">
        <!-- Top-Left Service Box (left / odd) -->
        <div class="flex min-h-[44px] items-start justify-start pt-5" data-testid="box-left-top">
          {@render playerSlot(leftPositions.left, 'left')}
        </div>

        <!-- Center Oversized Score -->
        <div class="flex flex-1 items-center justify-center">
          <span
            data-testid="score-left"
            class={cn(
              'font-extrabold leading-none tracking-tight text-white tabular-nums transition-transform duration-150 [text-shadow:0_2px_12px_rgba(15,23,42,0.22)]',
              popSide === 'left' && 'scale-[1.04]',
            )}
            style={interactive
              ? 'font-size: clamp(5.25rem, 22vh, 10.5rem);'
              : 'font-size: clamp(6rem, 28vh, 14rem);'}
          >
            {formatScore(leftScore)}
          </span>
        </div>

        <!-- Bottom-Left Service Box (right / even) + Swap Partners at 0-0 -->
        <div
          class="flex min-h-[44px] items-end justify-between gap-2"
          data-testid="box-left-bottom"
        >
          <div class="min-w-0 flex-1">
            {@render playerSlot(leftPositions.right, 'left')}
          </div>
          {#if showInitialControls && format === 'doubles' && onSwapPartners}
            <button
              type="button"
              aria-label={t('umpire.swap_partners')}
              title={t('umpire.swap_partners')}
              data-testid="swap-partners-left"
              class="pointer-events-auto inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-full border border-white/25 bg-slate-950/35 text-white transition-colors hover:bg-slate-950/55"
              onclick={() => onSwapPartners?.(leftTeam)}
            >
              <ArrowUpDown size={18} strokeWidth={1.75} />
            </button>
          {/if}
        </div>
      </div>
    {/if}
  </div>

  <!-- CENTER NET DIVIDER -->
  <div
    class={cn(
      'pointer-events-none relative z-30 shrink-0 bg-white/45',
      portrait ? 'h-[2px] w-full' : 'h-full w-[2px]',
    )}
    aria-hidden="true"
  ></div>

  <!-- SWAP COURT SIDES BUTTON (Centered on Net Line, Interactive Mode Only) -->
  {#if interactive && isLive && !disabled && onSwapSides}
    <button
      type="button"
      aria-label={t('umpire.swap_sides')}
      title={t('umpire.swap_sides')}
      data-testid="swap-sides-btn"
      class="absolute left-1/2 top-1/2 z-30 inline-flex min-h-11 min-w-11 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border border-white/30 bg-slate-950/75 text-white shadow-sm transition-colors hover:bg-slate-950/90 active:scale-95"
      onclick={() => onSwapSides?.()}
    >
      <ArrowLeftRight size={19} strokeWidth={1.75} />
    </button>
  {/if}

  <!-- RIGHT (or BOTTOM in portrait) HALF: Deep Tournament Teal #0F766E -->
  <div
    class={cn(
      'relative flex flex-1 overflow-hidden bg-[#0F766E] transition-opacity duration-200',
      rightDimmed && 'opacity-80',
    )}
    data-testid="court-half-right"
    data-team={rightTeam}
  >
    {#if rightServing}
      <div
        class="pointer-events-none absolute inset-x-0 top-0 z-20 h-[3px] bg-[#B8E635]"
        aria-hidden="true"
      ></div>
    {/if}

    {#if interactive}
      <button
        type="button"
        disabled={!canTap}
        aria-label={t('umpire.add_point_for', { team: rightTeamNames })}
        data-testid="tap-half-right"
        class="absolute inset-0 z-10 h-full w-full cursor-pointer bg-transparent transition-colors active:bg-[#115E59]/60 disabled:cursor-default"
        onclick={() => handleHalfTap('right', rightTeam)}
      ></button>
    {/if}

    {#if flashSide === 'right'}
      <div
        class="pointer-events-none absolute inset-0 z-10 bg-white/20 transition-opacity duration-150"
        aria-hidden="true"
      ></div>
    {/if}

    <!-- Subtle Court Markings (non-interactive) -->
    <div class="pointer-events-none absolute inset-0 z-10" aria-hidden="true">
      {#if portrait}
        <div class="absolute inset-3 rounded-sm border-[1.5px] border-white/20"></div>
        <div class="absolute inset-y-3 left-1/2 w-[1.5px] -translate-x-1/2 bg-white/20"></div>
      {:else}
        <div class="absolute inset-y-3 left-0 right-3 border-y-[1.5px] border-r-[1.5px] border-white/25"></div>
        <div class="absolute inset-x-3 top-1/2 h-[1.5px] -translate-y-1/2 bg-white/25"></div>
        <div class="absolute inset-y-3 left-[22%] w-[1.5px] bg-white/20"></div>
      {/if}
    </div>

    {#if portrait}
      <!-- Portrait Stacked Bottom Half -->
      <div class="pointer-events-none relative z-20 flex h-full w-full flex-col justify-between px-4 py-3">
        <div class="grid grid-cols-2 items-start gap-2">
          <div class="flex min-w-0 items-start gap-1.5" data-testid="box-right-top">
            {#if showInitialControls && format === 'doubles' && onSwapPartners}
              <button
                type="button"
                aria-label={t('umpire.swap_partners')}
                title={t('umpire.swap_partners')}
                data-testid="swap-partners-right"
                class="pointer-events-auto inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-full border border-white/25 bg-slate-950/35 text-white transition-colors hover:bg-slate-950/55"
                onclick={() => onSwapPartners?.(rightTeam)}
              >
                <ArrowUpDown size={18} strokeWidth={1.75} />
              </button>
            {/if}
            <div class="min-w-0 flex-1">
              {@render playerSlot(rightPositions.right, 'left', t('umpire.box_right'))}
            </div>
          </div>
          <div class="min-w-0" data-testid="box-right-bottom">
            {@render playerSlot(rightPositions.left, 'right', t('umpire.box_left'))}
          </div>
        </div>

        <div class="flex flex-1 items-center justify-center">
          <span
            data-testid="score-right"
            class={cn(
              'font-extrabold leading-none tracking-tight text-white tabular-nums transition-transform duration-150 [text-shadow:0_2px_12px_rgba(15,23,42,0.22)]',
              popSide === 'right' && 'scale-[1.04]',
            )}
            style="font-size: clamp(3.75rem, 13vh, 6rem);"
          >
            {formatScore(rightScore)}
          </span>
        </div>
      </div>
    {:else}
      <!-- Landscape Right Half: Top-Right = right box (even), Bottom-Right = left box (odd) -->
      <div class="pointer-events-none relative z-20 flex h-full w-full flex-col justify-between px-5 py-4 sm:px-7 sm:py-5">
        <!-- Top-Right Service Box (right / even) + Swap Partners at 0-0 -->
        <div
          class="flex min-h-[44px] items-start justify-between gap-2 pt-5"
          data-testid="box-right-top"
        >
          {#if showInitialControls && format === 'doubles' && onSwapPartners}
            <button
              type="button"
              aria-label={t('umpire.swap_partners')}
              title={t('umpire.swap_partners')}
              data-testid="swap-partners-right"
              class="pointer-events-auto inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-full border border-white/25 bg-slate-950/35 text-white transition-colors hover:bg-slate-950/55"
              onclick={() => onSwapPartners?.(rightTeam)}
            >
              <ArrowUpDown size={18} strokeWidth={1.75} />
            </button>
          {:else}
            <div></div>
          {/if}
          <div class="min-w-0 flex-1">
            {@render playerSlot(rightPositions.right, 'right')}
          </div>
        </div>

        <!-- Center Oversized Score -->
        <div class="flex flex-1 items-center justify-center">
          <span
            data-testid="score-right"
            class={cn(
              'font-extrabold leading-none tracking-tight text-white tabular-nums transition-transform duration-150 [text-shadow:0_2px_12px_rgba(15,23,42,0.22)]',
              popSide === 'right' && 'scale-[1.04]',
            )}
            style={interactive
              ? 'font-size: clamp(5.25rem, 22vh, 10.5rem);'
              : 'font-size: clamp(6rem, 28vh, 14rem);'}
          >
            {formatScore(rightScore)}
          </span>
        </div>

        <!-- Bottom-Right Service Box (left / odd) -->
        <div class="flex min-h-[44px] items-end justify-end" data-testid="box-right-bottom">
          {@render playerSlot(rightPositions.left, 'right')}
        </div>
      </div>
    {/if}
  </div>
</div>
