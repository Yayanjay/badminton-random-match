<script lang="ts">
  import { untrack } from 'svelte';
  import { Maximize2, Minimize2, WifiOff, X } from 'lucide-svelte';
  import { api, ApiClientError } from '$lib/api/client';
  import { i18n, t } from '$lib/i18n/index.svelte';
  import { app } from '$lib/stores/app.svelte';
  import { cn } from '$lib/utils';
  import type { CourtScoreboardResponse } from '$shared/types';
  import BadmintonCourtBoard from '$lib/components/BadmintonCourtBoard.svelte';
  import Button from '$lib/components/ui/Button.svelte';
  import Card from '$lib/components/ui/Card.svelte';

  interface Props {
    sessionId: string;
    courtNumber: number;
  }

  let { sessionId, courtNumber }: Props = $props();

  let board = $state<CourtScoreboardResponse | null>(null);
  let loading = $state(true);
  let notAvailable = $state(false);
  let currentEtag = $state<string | null>(null);
  let loadSeq = 0;

  let lastSuccessMs = $state(Date.now());
  let connectionFailed = $state(false);
  let nowMs = $state(Date.now());

  let isPortrait = $state(
    typeof window !== 'undefined' ? window.innerHeight > window.innerWidth : false,
  );
  let portraitTipDismissed = $state(false);
  let isFullscreen = $state(false);
  let fullscreenSupported = $state(false);

  const session = $derived(board?.session ?? null);
  const match = $derived(board?.match ?? null);
  const isSessionEnded = $derived(session?.status === 'completed');
  const isTotalMode = $derived(
    session?.scheduleMode === 'americano' || session?.scheduleMode === 'mexicano',
  );
  const showReconnecting = $derived(connectionFailed && nowMs - lastSuccessMs > 10_000);

  const elapsedSeconds = $derived.by(() => {
    const startedAt = match?.scoreDetail?.startedAtMs;
    if (startedAt === null || startedAt === undefined) return null;
    const end = match?.scoreDetail?.endedAtMs ?? nowMs;
    return Math.max(0, Math.floor((end - startedAt) / 1000));
  });

  const completedBanner = $derived.by(() => {
    if (!match || match.status !== 'completed') return '';
    const sA = match.teamAScore ?? 0;
    const sB = match.teamBScore ?? 0;
    if (sA === sB) {
      return t('scoreboard.draw_banner', { score: `${sA}–${sB}` });
    }
    const winners = (sA > sB ? match.teamA : match.teamB).map((p) => p.displayName).join(' & ');
    return t('scoreboard.winner_banner', { names: winners });
  });

  function formatDuration(totalSeconds: number): string {
    const mins = Math.floor(totalSeconds / 60);
    const secs = totalSeconds % 60;
    return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }

  async function fetchScoreboard(targetSid: string, targetCourt: number, silent = false) {
    const seq = silent ? loadSeq : ++loadSeq;
    if (!silent) {
      loading = true;
      notAvailable = false;
    }

    try {
      const res = await api.getCourtScoreboard(
        targetSid,
        targetCourt,
        silent ? currentEtag : null,
      );
      if (seq !== loadSeq || targetSid !== sessionId || targetCourt !== courtNumber) return;
      currentEtag = res.etag;
      lastSuccessMs = Date.now();
      connectionFailed = false;
      if (!res.notModified && res.data) {
        if (res.data.session.sport !== 'badminton') {
          board = res.data;
          notAvailable = true;
        } else {
          board = res.data;
          notAvailable = false;
        }
      }
    } catch (err) {
      if (seq !== loadSeq || targetSid !== sessionId || targetCourt !== courtNumber) return;
      if (
        err instanceof ApiClientError &&
        (err.status === 404 || err.status === 400 || err.code === 'NOT_FOUND')
      ) {
        board = null;
        notAvailable = true;
        connectionFailed = false;
      } else {
        connectionFailed = true;
      }
    } finally {
      if (!silent && seq === loadSeq) {
        loading = false;
      }
    }
  }

  // Initial load & reset on param changes
  $effect(() => {
    const sid = sessionId;
    const court = courtNumber;
    untrack(() => {
      board = null;
      currentEtag = null;
      connectionFailed = false;
      lastSuccessMs = Date.now();
      void fetchScoreboard(sid, court, false);
    });
  });

  // 1.8s lightweight ETag polling while session is active
  $effect(() => {
    if (typeof document === 'undefined') return;
    if (notAvailable || isSessionEnded) return;
    const sid = sessionId;
    const court = courtNumber;

    const timer = setInterval(() => {
      if (document.hidden) return;
      void fetchScoreboard(sid, court, true);
    }, 1800);

    const onVisibility = () => {
      if (!document.hidden) {
        void fetchScoreboard(sid, court, true);
      }
    };
    document.addEventListener('visibilitychange', onVisibility);

    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  });

  // Clock tick for timer display & stale reconnection threshold
  $effect(() => {
    const timer = setInterval(() => {
      nowMs = Date.now();
    }, 1000);
    return () => clearInterval(timer);
  });

  // Orientation & fullscreen capability detection
  $effect(() => {
    if (typeof window === 'undefined' || typeof document === 'undefined') return;
    fullscreenSupported = Boolean(
      document.fullscreenEnabled && document.documentElement?.requestFullscreen,
    );
    const updateOrientation = () => {
      isPortrait = window.innerHeight > window.innerWidth;
    };
    const updateFullscreen = () => {
      isFullscreen = Boolean(document.fullscreenElement);
    };
    updateOrientation();
    updateFullscreen();
    window.addEventListener('resize', updateOrientation);
    window.addEventListener('orientationchange', updateOrientation);
    document.addEventListener('fullscreenchange', updateFullscreen);
    return () => {
      window.removeEventListener('resize', updateOrientation);
      window.removeEventListener('orientationchange', updateOrientation);
      document.removeEventListener('fullscreenchange', updateFullscreen);
    };
  });

  async function toggleFullscreen() {
    if (typeof document === 'undefined' || !fullscreenSupported) return;
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
      } else {
        await document.documentElement.requestFullscreen();
      }
    } catch {
      // ignore browser fullscreen denial
    }
  }
</script>

{#if loading}
  <div class="flex min-h-dvh items-center justify-center bg-background p-6">
    <div class="w-full max-w-md space-y-3">
      <div class="h-10 animate-pulse rounded-md bg-muted"></div>
      <div class="h-52 animate-pulse rounded-xl bg-muted"></div>
    </div>
  </div>
{:else if notAvailable || !session}
  <div class="flex min-h-dvh items-center justify-center bg-background p-4 text-foreground">
    <Card class="w-full max-w-sm space-y-4 p-6 text-center">
      <p class="text-base font-semibold text-foreground">{t('umpire.err_not_available')}</p>
      <Button variant="outline" class="w-full" onclick={() => app.navigate('/')}>
        {t('umpire.back_home')}
      </Button>
    </Card>
  </div>
{:else if isSessionEnded}
  <!-- SESSION ENDED -->
  <div class="flex min-h-dvh items-center justify-center bg-background p-4 text-foreground">
    <Card class="w-full max-w-md space-y-4 p-6 text-center">
      <span
        class="inline-flex items-center rounded-full border border-border bg-muted px-3 py-1 text-xs font-semibold text-muted-foreground tabular-nums"
      >
        {t('live.court', { n: courtNumber })} · {t('scoreboard.session_ended')}
      </span>
      <h1 class="text-2xl font-bold tracking-tight text-foreground">{session.title}</h1>
      {#if match && match.teamAScore !== null && match.teamBScore !== null}
        <div class="rounded-xl bg-muted p-4">
          <div class="text-3xl font-extrabold text-foreground tabular-nums">
            {match.teamAScore} – {match.teamBScore}
          </div>
          <p class="mt-1 text-xs font-medium text-muted-foreground">
            {match.teamA.map((p) => p.displayName).join(' & ')} {t('live.vs')}
            {match.teamB.map((p) => p.displayName).join(' & ')}
          </p>
        </div>
      {/if}
      <Button
        class="w-full"
        onclick={() => app.navigate(`/leaderboard/session/${encodeURIComponent(sessionId)}`)}
      >
        {t('umpire.view_leaderboard')}
      </Button>
    </Card>
  </div>
{:else if !match || !match.liveState}
  <!-- IDLE / WAITING FOR FIRST MATCH ON COURT N -->
  <div class="flex min-h-dvh flex-col bg-background text-foreground">
    <header class="flex h-14 items-center justify-between border-b border-border bg-card px-4">
      <div class="flex min-w-0 items-center gap-2">
        <span
          class="inline-flex shrink-0 items-center rounded-full border border-primary-border bg-primary-soft px-3 py-0.5 text-xs font-bold text-primary-ink tabular-nums"
        >
          {t('live.court', { n: courtNumber })}
        </span>
        <span class="truncate text-sm font-semibold text-foreground">{session.title}</span>
      </div>

      <div
        role="group"
        aria-label={t('lang.toggle')}
        class="inline-flex shrink-0 items-center rounded-sm bg-muted p-0.5"
      >
        <button
          type="button"
          aria-pressed={i18n.locale === 'id'}
          class={cn(
            'h-11 min-w-[44px] rounded-[4px] px-2 text-xs font-semibold transition-colors',
            i18n.locale === 'id'
              ? 'bg-card text-foreground shadow-sm'
              : 'text-muted-foreground hover:text-foreground',
          )}
          onclick={() => i18n.setLocale('id')}
        >
          ID
        </button>
        <button
          type="button"
          aria-pressed={i18n.locale === 'en'}
          class={cn(
            'h-11 min-w-[44px] rounded-[4px] px-2 text-xs font-semibold transition-colors',
            i18n.locale === 'en'
              ? 'bg-card text-foreground shadow-sm'
              : 'text-muted-foreground hover:text-foreground',
          )}
          onclick={() => i18n.setLocale('en')}
        >
          EN
        </button>
      </div>
    </header>

    <main class="flex flex-1 flex-col items-center justify-center px-6 text-center">
      <span
        class="inline-flex items-center gap-2 rounded-full border border-primary-border bg-primary-soft px-4 py-1 text-sm font-bold text-primary-ink tabular-nums"
      >
        <span class="h-2 w-2 animate-pulse rounded-full bg-primary" aria-hidden="true"></span>
        <span>{t('live.court', { n: courtNumber })}</span>
      </span>
      <h1 class="mt-4 text-2xl font-bold tracking-tight text-foreground">
        {t('scoreboard.waiting_title')}
      </h1>
      <p class="mt-2 max-w-md text-sm text-muted-foreground">
        {t('scoreboard.waiting_desc', { n: courtNumber })}
      </p>
    </main>
  </div>
{:else}
  <!-- FULL-SCREEN PUBLIC READ-ONLY COURT SCOREBOARD -->
  <div
    class="fixed inset-0 flex flex-col overflow-hidden bg-[#0F172A] text-white"
    style="touch-action: manipulation; user-select: none; -webkit-tap-highlight-color: transparent;"
  >
    <!-- Minimal Floating Top Bar -->
    <header
      class="z-30 flex min-h-[48px] shrink-0 items-center justify-between gap-2 bg-slate-950/75 px-3 text-white backdrop-blur-sm sm:px-4"
    >
      <div class="flex min-w-0 items-center gap-2">
        <span
          class="inline-flex shrink-0 items-center rounded-full bg-white/15 px-2.5 py-0.5 text-xs font-bold text-white tabular-nums"
        >
          {t('live.court', { n: courtNumber })}
        </span>
        <span class="truncate text-sm font-semibold text-white/95">{session.title}</span>
      </div>

      <div class="hidden shrink-0 items-center gap-2 text-xs font-semibold text-white/85 tabular-nums sm:flex">
        {#if elapsedSeconds !== null}
          <span data-testid="scoreboard-timer">{formatDuration(elapsedSeconds)}</span>
          <span class="text-white/35" aria-hidden="true">|</span>
        {/if}
        <span>
          {isTotalMode
            ? t('umpire.target_total', { n: session.targetScore })
            : t('umpire.target_to', { n: session.targetScore })}
        </span>
      </div>

      <div class="flex shrink-0 items-center gap-1.5">
        {#if match.status === 'pending'}
          <span
            class="inline-flex items-center gap-1.5 rounded-full bg-white/10 px-2.5 py-1 text-xs font-semibold text-white"
            data-testid="scoreboard-live-badge"
          >
            <span class="h-1.5 w-1.5 animate-pulse rounded-full bg-[#B8E635]" aria-hidden="true"></span>
            <span>{t('scoreboard.live')}</span>
          </span>
        {/if}

        <div
          role="group"
          aria-label={t('lang.toggle')}
          class="inline-flex shrink-0 items-center rounded-sm bg-white/10 p-0.5"
        >
          <button
            type="button"
            aria-pressed={i18n.locale === 'id'}
            class={cn(
              'min-h-[44px] min-w-[44px] rounded-[4px] px-1.5 text-xs font-semibold transition-colors',
              i18n.locale === 'id'
                ? 'bg-white text-slate-950'
                : 'text-white/80 hover:text-white',
            )}
            onclick={() => i18n.setLocale('id')}
          >
            ID
          </button>
          <button
            type="button"
            aria-pressed={i18n.locale === 'en'}
            class={cn(
              'min-h-[44px] min-w-[44px] rounded-[4px] px-1.5 text-xs font-semibold transition-colors',
              i18n.locale === 'en'
                ? 'bg-white text-slate-950'
                : 'text-white/80 hover:text-white',
            )}
            onclick={() => i18n.setLocale('en')}
          >
            EN
          </button>
        </div>

        {#if fullscreenSupported}
          <button
            type="button"
            aria-label={t('scoreboard.fullscreen')}
            title={t('scoreboard.fullscreen')}
            class="inline-flex min-h-11 min-w-11 items-center justify-center rounded-sm text-white/90 transition-colors hover:bg-white/10 hover:text-white"
            onclick={() => void toggleFullscreen()}
          >
            {#if isFullscreen}
              <Minimize2 size={18} strokeWidth={1.75} />
            {:else}
              <Maximize2 size={18} strokeWidth={1.75} />
            {/if}
          </button>
        {/if}
      </div>
    </header>

    <!-- Court Scoreboard (Read-Only: interactive={false}, ZERO edit controls in DOM) -->
    <div class="relative flex min-h-0 flex-1 flex-col">
      <BadmintonCourtBoard
        interactive={false}
        portrait={isPortrait}
        format={session.format}
        matchStatus={match.status}
        teamA={match.teamA}
        teamB={match.teamB}
        liveState={match.liveState}
      />

      {#if match.status === 'completed'}
        <div
          class="pointer-events-none absolute inset-x-4 top-1/2 z-30 flex -translate-y-1/2 flex-col items-center gap-2 text-center"
        >
          <div
            class="rounded-full border border-white/25 bg-slate-950/85 px-5 py-2 text-sm font-bold text-white shadow-lg backdrop-blur-sm sm:text-base"
            data-testid="scoreboard-final-banner"
          >
            {completedBanner}
          </div>
        </div>
        <div
          class="z-30 shrink-0 border-t border-white/15 bg-slate-950/85 px-4 py-2.5 text-center text-xs font-medium text-slate-200"
        >
          {t('scoreboard.waiting_next', { n: courtNumber })}
        </div>
      {/if}

      {#if showReconnecting}
        <div
          role="status"
          class="pointer-events-none absolute bottom-3 left-1/2 z-40 inline-flex -translate-x-1/2 items-center gap-1.5 rounded-full border border-amber-400/40 bg-amber-950/90 px-3.5 py-1.5 text-xs font-semibold text-amber-200 shadow-lg"
        >
          <WifiOff size={14} strokeWidth={2} />
          <span>{t('scoreboard.reconnecting')}</span>
        </div>
      {/if}
    </div>

    <!-- Subtle Dismissible Portrait Tip (Never blocks spectators) -->
    {#if isPortrait && !portraitTipDismissed && match.status === 'pending'}
      <div
        class="z-30 flex min-h-[44px] shrink-0 items-center justify-between gap-2 border-t border-white/15 bg-slate-950/90 px-3 text-xs text-slate-300 pb-[env(safe-area-inset-bottom)]"
      >
        <span class="truncate">{t('scoreboard.portrait_tip')}</span>
        <button
          type="button"
          aria-label={t('common.close')}
          class="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-sm text-slate-300 hover:bg-white/10 hover:text-white"
          onclick={() => (portraitTipDismissed = true)}
        >
          <X size={16} strokeWidth={1.75} />
        </button>
      </div>
    {/if}
  </div>
{/if}
