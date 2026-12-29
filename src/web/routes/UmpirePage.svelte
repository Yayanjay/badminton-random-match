<script lang="ts">
  import { untrack } from 'svelte';
  import {
    AlertTriangle,
    ArrowLeft,
    CheckCircle2,
    Delete,
    Link2,
    ListOrdered,
    Lock,
    Maximize2,
    Minimize2,
    Monitor,
    Pause,
    Play,
    RotateCw,
    Smartphone,
    Undo2,
    WifiOff,
  } from 'lucide-svelte';
  import { api, ApiClientError } from '$lib/api/client';
  import {
    enterLandscapeFullscreen,
    exitLandscapeFullscreen,
    isFullscreenSupported,
    subscribeFullscreenChange,
    toggleLandscapeFullscreen,
  } from '$lib/fullscreen';
  import { i18n, t } from '$lib/i18n/index.svelte';
  import { app } from '$lib/stores/app.svelte';
  import { cn, copyTextToClipboard, getCourtScoreboardUrl } from '$lib/utils';
  import {
    appendRally,
    createInitialBadmintonLiveDetail,
    replayBadmintonLiveState,
    swapInitialTeamOrder,
    toggleInitialServerTeam,
    toggleSidesSwapped,
    undoLastRally,
  } from '$shared/scoring/badminton-live';
  import type {
    BadmintonLiveMatchDto,
    BadmintonLiveScoreDetail,
    BadmintonLiveState,
    BadmintonTeamSide,
    CourtScoreboardResponse,
  } from '$shared/types';
  import BadmintonCourtBoard from '$lib/components/BadmintonCourtBoard.svelte';
  import Alert from '$lib/components/ui/Alert.svelte';
  import Button from '$lib/components/ui/Button.svelte';
  import Card from '$lib/components/ui/Card.svelte';
  import Sheet from '$lib/components/ui/Sheet.svelte';

  interface Props {
    sessionId: string;
    courtNumber: number;
  }

  let { sessionId, courtNumber }: Props = $props();

  let board = $state<CourtScoreboardResponse | null>(null);
  let loading = $state(true);
  let notAvailable = $state(false);
  let loadError = $state(false);
  let currentEtag = $state<string | null>(null);
  let loadSeq = 0;

  // PIN unlock state
  let pin = $state('');
  let unlockBusy = $state(false);
  let pinError = $state<string | null>(null);
  let rateLimitedMinutes = $state<number | null>(null);

  // Local optimistic scoring & single-flight sync state
  let activeMatchId = $state<string | null>(null);
  let localDetail = $state<BadmintonLiveScoreDetail | null>(null);
  let serverRevision = $state(0);
  let inFlight = false;
  let queuedDetail: BadmintonLiveScoreDetail | null = null;
  let retryTimer: ReturnType<typeof setTimeout> | null = null;
  let syncingDelayTimer: ReturnType<typeof setTimeout> | null = null;
  let syncStatus = $state<'idle' | 'syncing' | 'offline'>('idle');
  let showSyncingLabel = $state(false);

  // Timer state
  let timerPaused = $state(false);
  let timerPausedElapsedMs = $state(0);
  let nowMs = $state(Date.now());

  // Modals / Sheets
  let rallyOpen = $state(false);
  let menuOpen = $state(false);
  let finishOpen = $state(false);
  let finishing = $state(false);
  let allowAmericanoOverride = $state(false);
  let finishError = $state<string | null>(null);
  let lockBusy = $state(false);

  // Portrait orientation guard & fullscreen state
  let isPortrait = $state(
    typeof window !== 'undefined' ? window.innerHeight > window.innerWidth : false,
  );
  let allowPortrait = $state(false);
  let fullscreenSupported = $state(false);
  let isFullscreen = $state(false);

  const session = $derived(board?.session ?? null);
  const match = $derived(board?.match ?? null);
  const isSessionEnded = $derived(session?.status === 'completed');
  const isUnlocked = $derived(
    Boolean(
      board &&
        board.session.status === 'active' &&
        board.session.sport === 'badminton' &&
        (board.auth.isHost || board.auth.isUmpireForCourt),
    ),
  );
  const isPendingMatch = $derived(Boolean(match && match.status === 'pending'));
  const isTotalMode = $derived(
    session?.scheduleMode === 'americano' || session?.scheduleMode === 'mexicano',
  );
  const courtNumbers = $derived(
    Array.from({ length: Math.max(1, session?.courtCount ?? 1) }, (_, idx) => idx + 1),
  );

  const liveState = $derived.by<BadmintonLiveState | null>(() => {
    if (!session || !match) return null;
    if (match.status === 'pending' && localDetail) {
      return replayBadmintonLiveState(localDetail, {
        format: session.format,
        targetScore: session.targetScore,
        scheduleMode: session.scheduleMode,
      });
    }
    return match.liveState;
  });

  const isFinishReady = $derived.by(() => {
    if (!liveState || !isPendingMatch) return false;
    if (!liveState.isTargetReached) return false;
    if (isTotalMode) return true;
    return liveState.scoreA !== liveState.scoreB;
  });

  const teamANames = $derived(match ? match.teamA.map((p) => p.displayName).join(' & ') : '');
  const teamBNames = $derived(match ? match.teamB.map((p) => p.displayName).join(' & ') : '');

  const elapsedSeconds = $derived.by(() => {
    if (!localDetail) return null;
    if (timerPaused) {
      return Math.max(0, Math.floor(timerPausedElapsedMs / 1000));
    }
    if (localDetail.startedAtMs === null) return null;
    const end = localDetail.endedAtMs ?? nowMs;
    return Math.max(0, Math.floor((end - localDetail.startedAtMs) / 1000));
  });

  const isTimerRunning = $derived(
    Boolean(localDetail && localDetail.startedAtMs !== null && !timerPaused),
  );

  const rallyEntries = $derived.by(() => {
    if (!localDetail || !match) return [];
    let scoreA = 0;
    let scoreB = 0;
    const items: Array<{
      index: number;
      winner: BadmintonTeamSide;
      winnerNames: string;
      scoreText: string;
    }> = [];
    for (let i = 0; i < localDetail.rallyHistory.length; i += 1) {
      const winner = localDetail.rallyHistory[i];
      if (winner === 'A') scoreA += 1;
      else scoreB += 1;
      items.push({
        index: i + 1,
        winner,
        winnerNames: winner === 'A' ? teamANames : teamBNames,
        scoreText: `${scoreA}–${scoreB}`,
      });
    }
    return items.reverse();
  });

  const completedWinnerBanner = $derived.by(() => {
    if (!match || match.status !== 'completed') return '';
    const sA = match.teamAScore ?? 0;
    const sB = match.teamBScore ?? 0;
    if (sA === sB) {
      return t('scoreboard.draw_banner', { score: `${sA}–${sB}` });
    }
    const winners = sA > sB ? teamANames : teamBNames;
    return t('scoreboard.winner_banner', { names: winners });
  });

  function formatDuration(totalSeconds: number): string {
    const mins = Math.floor(totalSeconds / 60);
    const secs = totalSeconds % 60;
    return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }

  function clearSyncTimers() {
    if (retryTimer) {
      clearTimeout(retryTimer);
      retryTimer = null;
    }
    if (syncingDelayTimer) {
      clearTimeout(syncingDelayTimer);
      syncingDelayTimer = null;
    }
    showSyncingLabel = false;
  }

  function hydrateMatchState(nextBoard: CourtScoreboardResponse) {
    const nextMatch = nextBoard.match;
    if (!nextMatch || nextMatch.status !== 'pending') {
      activeMatchId = null;
      localDetail = null;
      serverRevision = 0;
      queuedDetail = null;
      syncStatus = 'idle';
      timerPaused = false;
      timerPausedElapsedMs = 0;
      clearSyncTimers();
      return;
    }

    const detail =
      nextMatch.scoreDetail ??
      createInitialBadmintonLiveDetail({
        teamA: nextMatch.teamA.map((p) => p.id),
        teamB: nextMatch.teamB.map((p) => p.id),
      });

    if (activeMatchId !== nextMatch.id) {
      activeMatchId = nextMatch.id;
      localDetail = detail;
      serverRevision = detail.revision;
      queuedDetail = null;
      syncStatus = 'idle';
      timerPaused = false;
      timerPausedElapsedMs = 0;
      clearSyncTimers();
    } else if (!inFlight && !queuedDetail && detail.revision >= serverRevision) {
      localDetail = detail;
      serverRevision = detail.revision;
    }
  }

  async function fetchScoreboard(targetSid: string, targetCourt: number, silent = false) {
    const seq = silent ? loadSeq : ++loadSeq;
    if (!silent) {
      loading = true;
      notAvailable = false;
      loadError = false;
    }
    try {
      const res = await api.getCourtScoreboard(
        targetSid,
        targetCourt,
        silent ? currentEtag : null,
      );
      if (seq !== loadSeq || targetSid !== sessionId || targetCourt !== courtNumber) return;
      currentEtag = res.etag;
      if (!res.notModified && res.data) {
        if (res.data.session.sport !== 'badminton') {
          board = res.data;
          notAvailable = true;
        } else {
          board = res.data;
          notAvailable = false;
          hydrateMatchState(res.data);
        }
      }
      loadError = false;
    } catch (err) {
      if (seq !== loadSeq || targetSid !== sessionId || targetCourt !== courtNumber) return;
      if (
        err instanceof ApiClientError &&
        (err.status === 404 || err.status === 400 || err.code === 'NOT_FOUND')
      ) {
        board = null;
        notAvailable = true;
        loadError = false;
      } else if (!silent) {
        loadError = true;
      }
    } finally {
      if (!silent && seq === loadSeq) {
        loading = false;
      }
    }
  }

  // Initial load & reset on sessionId / courtNumber navigation
  $effect(() => {
    const sid = sessionId;
    const court = courtNumber;
    untrack(() => {
      board = null;
      currentEtag = null;
      activeMatchId = null;
      localDetail = null;
      serverRevision = 0;
      inFlight = false;
      queuedDetail = null;
      syncStatus = 'idle';
      clearSyncTimers();
      pin = '';
      pinError = null;
      rateLimitedMinutes = null;
      rallyOpen = false;
      menuOpen = false;
      finishOpen = false;
      finishError = null;
      allowAmericanoOverride = false;
      timerPaused = false;
      timerPausedElapsedMs = 0;
      void fetchScoreboard(sid, court, false);
    });
  });

  // Orientation & online recovery listeners
  $effect(() => {
    if (typeof window === 'undefined') return;
    const updateOrientation = () => {
      isPortrait = window.innerHeight > window.innerWidth;
    };
    const onOnline = () => {
      if (queuedDetail && !inFlight) {
        void flushSyncQueue();
      }
    };
    updateOrientation();
    window.addEventListener('resize', updateOrientation);
    window.addEventListener('orientationchange', updateOrientation);
    window.addEventListener('online', onOnline);
    return () => {
      window.removeEventListener('resize', updateOrientation);
      window.removeEventListener('orientationchange', updateOrientation);
      window.removeEventListener('online', onOnline);
      clearSyncTimers();
    };
  });

  // Fullscreen capability & state subscription + clean exit on unmount
  $effect(() => {
    fullscreenSupported = isFullscreenSupported();
    const unsubscribe = subscribeFullscreenChange((active) => {
      isFullscreen = active;
    });
    return () => {
      unsubscribe();
      void exitLandscapeFullscreen();
    };
  });

  // Tick match timer display every second while running
  $effect(() => {
    if (!isTimerRunning) return;
    nowMs = Date.now();
    const timer = setInterval(() => {
      nowMs = Date.now();
    }, 1000);
    return () => clearInterval(timer);
  });

  // Light polling when unlocked & waiting for next pending match on Court N
  $effect(() => {
    if (typeof document === 'undefined') return;
    if (!isUnlocked || isPendingMatch || isSessionEnded) return;
    const sid = sessionId;
    const court = courtNumber;

    const timer = setInterval(() => {
      if (document.hidden) return;
      void fetchScoreboard(sid, court, true);
    }, 2500);

    const onVis = () => {
      if (!document.hidden) {
        void fetchScoreboard(sid, court, true);
      }
    };
    document.addEventListener('visibilitychange', onVis);

    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVis);
    };
  });

  // --- PIN Unlock Actions ---

  function pressPinDigit(digit: string) {
    if (unlockBusy || pin.length >= 6) return;
    pinError = null;
    pin += digit;
  }

  function backspacePin() {
    if (unlockBusy || pin.length === 0) return;
    pin = pin.slice(0, -1);
  }

  function clearPin() {
    if (unlockBusy) return;
    pin = '';
    pinError = null;
  }

  async function submitUnlock() {
    if (unlockBusy || pin.length < 4) return;
    unlockBusy = true;
    pinError = null;

    try {
      await api.unlockUmpire(sessionId, {
        pin,
        courtNumber,
      });
      pin = '';
      currentEtag = null;
      await fetchScoreboard(sessionId, courtNumber, false);
      app.toast(t('umpire.unlocked_toast', { n: courtNumber }), 'success');
    } catch (err) {
      if (err instanceof ApiClientError) {
        if (err.code === 'INVALID_PIN') {
          pinError = t('umpire.err_invalid_pin');
          pin = '';
        } else if (err.code === 'RATE_LIMITED') {
          const secs =
            typeof err.details?.retryAfterSeconds === 'number'
              ? err.details.retryAfterSeconds
              : 900;
          rateLimitedMinutes = Math.max(1, Math.ceil(secs / 60));
          pin = '';
        } else if (err.code === 'UMPIRE_NOT_ENABLED') {
          currentEtag = null;
          await fetchScoreboard(sessionId, courtNumber, false);
          pinError = t('umpire.err_disabled');
          pin = '';
        } else if (err.code === 'SESSION_NOT_ACTIVE') {
          currentEtag = null;
          await fetchScoreboard(sessionId, courtNumber, false);
          pin = '';
        } else if (err.code === 'NETWORK_ERROR') {
          pinError = t('auth.network');
        } else {
          pinError = t('err.generic');
        }
      } else {
        pinError = t('auth.network');
      }
    } finally {
      unlockBusy = false;
    }
  }

  function handleWindowKeydown(e: KeyboardEvent) {
    if (finishOpen) {
      if (e.key === 'Escape' && !finishing) {
        e.preventDefault();
        finishOpen = false;
      }
      return;
    }
    if (isUnlocked || loading || notAvailable || isSessionEnded || !session?.umpireEnabled) return;
    if (rateLimitedMinutes !== null) return;
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key >= '0' && e.key <= '9') {
      e.preventDefault();
      pressPinDigit(e.key);
    } else if (e.key === 'Backspace') {
      e.preventDefault();
      backspacePin();
    } else if (e.key === 'Enter' && pin.length >= 4) {
      e.preventDefault();
      void submitUnlock();
    }
  }

  // --- Optimistic Mutations & Single-Flight Sync Queue ---

  function dropToUnlockWithMessage(message: string) {
    void exitLandscapeFullscreen();
    queuedDetail = null;
    inFlight = false;
    syncStatus = 'idle';
    clearSyncTimers();
    if (board) {
      board = {
        ...board,
        auth: {
          isHost: false,
          isUmpireForCourt: false,
        },
      };
    }
    pin = '';
    pinError = message;
  }

  function enqueueSync(nextDetail: BadmintonLiveScoreDetail) {
    localDetail = nextDetail;
    queuedDetail = nextDetail;
    if (!inFlight) {
      void flushSyncQueue();
    }
  }

  async function flushSyncQueue() {
    if (inFlight || !queuedDetail || !activeMatchId) return;
    const matchId = activeMatchId;
    const detailToSend = queuedDetail;
    queuedDetail = null;
    inFlight = true;
    syncStatus = 'syncing';
    if (retryTimer) {
      clearTimeout(retryTimer);
      retryTimer = null;
    }
    if (!syncingDelayTimer) {
      syncingDelayTimer = setTimeout(() => {
        if (syncStatus === 'syncing') {
          showSyncingLabel = true;
        }
      }, 1200);
    }

    try {
      const res = await api.updateLiveScore(matchId, {
        detail: detailToSend,
        expectedRevision: serverRevision,
      });
      if (activeMatchId !== matchId) return;

      const nextRev = res.match.scoreDetail?.revision ?? serverRevision + 1;
      serverRevision = nextRev;
      if (localDetail && !queuedDetail) {
        localDetail = { ...localDetail, revision: nextRev };
      }

      if (!queuedDetail) {
        syncStatus = 'idle';
        clearSyncTimers();
      }
    } catch (err) {
      if (activeMatchId !== matchId) return;

      if (err instanceof ApiClientError) {
        if (err.code === 'REVISION_CONFLICT') {
          const details = err.details as
            | { currentRevision?: number; match?: BadmintonLiveMatchDto }
            | undefined;
          const serverMatch = details?.match;
          if (serverMatch?.scoreDetail) {
            localDetail = serverMatch.scoreDetail;
            serverRevision = serverMatch.scoreDetail.revision;
          } else if (match) {
            const fallback = createInitialBadmintonLiveDetail({
              teamA: match.teamA.map((p) => p.id),
              teamB: match.teamB.map((p) => p.id),
            });
            localDetail = fallback;
            serverRevision = details?.currentRevision ?? 0;
          }
          queuedDetail = null;
          syncStatus = 'idle';
          clearSyncTimers();
          app.toast(t('umpire.conflict_synced'), 'default');
          return;
        }

        if (err.code === 'UNAUTHORIZED') {
          dropToUnlockWithMessage(t('umpire.err_session_revoked'));
          return;
        }

        if (err.code === 'FORBIDDEN') {
          dropToUnlockWithMessage(t('umpire.err_wrong_court'));
          return;
        }

        if (err.code === 'MATCH_ALREADY_COMPLETED' || err.code === 'SESSION_NOT_ACTIVE') {
          queuedDetail = null;
          syncStatus = 'idle';
          clearSyncTimers();
          currentEtag = null;
          void fetchScoreboard(sessionId, courtNumber, false);
          return;
        }

        if (err.code === 'NETWORK_ERROR') {
          queuedDetail = localDetail ?? detailToSend;
          syncStatus = 'offline';
          showSyncingLabel = false;
          if (syncingDelayTimer) {
            clearTimeout(syncingDelayTimer);
            syncingDelayTimer = null;
          }
          retryTimer = setTimeout(() => {
            void flushSyncQueue();
          }, 2500);
          return;
        }
      }

      // Unexpected error: drop queue and refresh authoritative state
      queuedDetail = null;
      syncStatus = 'idle';
      clearSyncTimers();
      app.toast(t('err.generic'), 'error');
      currentEtag = null;
      void fetchScoreboard(sessionId, courtNumber, false);
    } finally {
      inFlight = false;
      if (queuedDetail && syncStatus !== 'offline') {
        void flushSyncQueue();
      }
    }
  }

  function handlePoint(team: BadmintonTeamSide) {
    if (!localDetail || !isPendingMatch || finishing) return;
    try {
      const next = appendRally(localDetail, team);
      enqueueSync(next);
    } catch {
      app.toast(t('err.generic'), 'error');
    }
  }

  function handleUndo() {
    if (!localDetail || !isPendingMatch || finishing || localDetail.rallyHistory.length === 0) {
      return;
    }
    const next = undoLastRally(localDetail);
    enqueueSync(next);
  }

  function handleSwapPartners(team: BadmintonTeamSide) {
    if (!localDetail || !isPendingMatch || finishing || localDetail.rallyHistory.length > 0) {
      return;
    }
    try {
      const next = swapInitialTeamOrder(localDetail, team);
      enqueueSync(next);
    } catch {
      // ignore if singles or rallies started
    }
  }

  function handleToggleInitialServer() {
    if (!localDetail || !isPendingMatch || finishing || localDetail.rallyHistory.length > 0) {
      return;
    }
    try {
      const next = toggleInitialServerTeam(localDetail);
      enqueueSync(next);
    } catch {
      // ignore
    }
  }

  function handleSwapSides() {
    if (!localDetail || !isPendingMatch || finishing) return;
    const next = toggleSidesSwapped(localDetail);
    enqueueSync(next);
  }

  function handleToggleTimer() {
    if (!localDetail || !isPendingMatch || finishing) return;
    const now = Date.now();
    if (isTimerRunning) {
      timerPausedElapsedMs = Math.max(0, now - (localDetail.startedAtMs ?? now));
      timerPaused = true;
    } else {
      const nextStartedAt = timerPaused ? Math.max(0, now - timerPausedElapsedMs) : now;
      timerPaused = false;
      nowMs = now;
      const next: BadmintonLiveScoreDetail = {
        ...localDetail,
        startedAtMs: nextStartedAt,
      };
      enqueueSync(next);
    }
  }

  function openFinishDialog() {
    if (!localDetail || !liveState || !isPendingMatch) return;
    finishError = null;
    allowAmericanoOverride = false;
    finishOpen = true;
  }

  const finishNeedsOverride = $derived(
    Boolean(
      isTotalMode &&
        session &&
        liveState &&
        liveState.scoreA + liveState.scoreB !== session.targetScore,
    ),
  );
  const finishHasStandardTie = $derived(
    Boolean(!isTotalMode && liveState && liveState.scoreA === liveState.scoreB),
  );
  const canConfirmFinish = $derived(
    Boolean(
      !finishing &&
        !finishHasStandardTie &&
        (!finishNeedsOverride || allowAmericanoOverride),
    ),
  );

  async function confirmFinishMatch() {
    if (!localDetail || !match || !canConfirmFinish) return;
    finishing = true;
    finishError = null;

    // Cancel any queued retry before submitting authoritative finish
    queuedDetail = null;
    clearSyncTimers();

    try {
      await api.finishLiveMatch(match.id, {
        detail: localDetail,
        allowAmericanoOverride: isTotalMode ? allowAmericanoOverride : false,
      });
      finishOpen = false;
      app.toast(t('umpire.match_finished_toast'), 'success');
      currentEtag = null;
      await fetchScoreboard(sessionId, courtNumber, false);
    } catch (err) {
      if (err instanceof ApiClientError) {
        if (err.code === 'UNAUTHORIZED') {
          finishOpen = false;
          dropToUnlockWithMessage(t('umpire.err_session_revoked'));
        } else if (err.code === 'FORBIDDEN') {
          finishOpen = false;
          dropToUnlockWithMessage(t('umpire.err_wrong_court'));
        } else if (err.code === 'MATCH_ALREADY_COMPLETED' || err.code === 'SESSION_NOT_ACTIVE') {
          finishOpen = false;
          currentEtag = null;
          await fetchScoreboard(sessionId, courtNumber, false);
        } else if (err.code === 'VALIDATION_ERROR') {
          finishError = isTotalMode && session
            ? t('score.must_sum', { total: session.targetScore })
            : t('umpire.err_tie_standard');
        } else {
          finishError = t('err.generic');
        }
      } else {
        finishError = t('auth.network');
      }
    } finally {
      finishing = false;
    }
  }

  async function copyScoreboardLink() {
    const ok = await copyTextToClipboard(getCourtScoreboardUrl(sessionId, courtNumber));
    if (ok) {
      app.toast(t('umpire.scoreboard_link_copied', { n: courtNumber }), 'success');
    } else {
      app.toast(t('err.generic'), 'error');
    }
  }

  async function lockUmpireMode() {
    if (lockBusy) return;
    lockBusy = true;
    try {
      await api.lockUmpire(sessionId);
      void exitLandscapeFullscreen();
      menuOpen = false;
      queuedDetail = null;
      clearSyncTimers();
      app.toast(t('umpire.locked_toast'), 'default');
      currentEtag = null;
      await fetchScoreboard(sessionId, courtNumber, false);
    } catch {
      app.toast(t('err.generic'), 'error');
    } finally {
      lockBusy = false;
    }
  }
</script>

<svelte:window onkeydown={handleWindowKeydown} />

{#if loading}
  <div class="flex min-h-dvh items-center justify-center bg-background p-6">
    <div class="w-full max-w-sm space-y-3">
      <div class="h-10 animate-pulse rounded-md bg-muted"></div>
      <div class="h-44 animate-pulse rounded-xl bg-muted"></div>
    </div>
  </div>
{:else if notAvailable || (!board && !loadError)}
  <div class="flex min-h-dvh flex-col bg-background text-foreground">
    <header class="flex h-14 items-center justify-between border-b border-border bg-card px-4">
      <div class="flex items-center gap-2">
        <button
          type="button"
          aria-label={t('common.back')}
          class="inline-flex h-11 w-11 items-center justify-center rounded-sm text-foreground hover:bg-muted"
          onclick={() => app.navigate('/')}
        >
          <ArrowLeft size={20} strokeWidth={1.75} />
        </button>
        <span class="text-base font-bold tracking-tight">{t('app.name')}</span>
      </div>
    </header>
    <main class="mx-auto flex w-full max-w-md flex-1 items-center justify-center p-4">
      <Card class="w-full space-y-4 p-6 text-center">
        <p class="text-base font-semibold text-foreground">{t('umpire.err_not_available')}</p>
        <Button variant="outline" class="w-full" onclick={() => app.navigate('/')}>
          {t('umpire.back_home')}
        </Button>
      </Card>
    </main>
  </div>
{:else if loadError}
  <div class="flex min-h-dvh items-center justify-center bg-background p-4">
    <Card class="w-full max-w-sm space-y-4 p-6 text-center">
      <p class="text-sm text-muted-foreground">{t('auth.network')}</p>
      <Button
        variant="outline"
        class="w-full"
        onclick={() => void fetchScoreboard(sessionId, courtNumber, false)}
      >
        {t('common.retry')}
      </Button>
    </Card>
  </div>
{:else if isSessionEnded && session}
  <div class="flex min-h-dvh flex-col bg-background text-foreground">
    <header class="flex h-14 items-center justify-between border-b border-border bg-card px-4">
      <div class="flex items-center gap-2">
        <button
          type="button"
          aria-label={t('common.back')}
          class="inline-flex h-11 w-11 items-center justify-center rounded-sm text-foreground hover:bg-muted"
          onclick={() => app.navigate('/')}
        >
          <ArrowLeft size={20} strokeWidth={1.75} />
        </button>
        <span class="text-base font-bold tracking-tight">{t('app.name')}</span>
      </div>
    </header>
    <main class="mx-auto flex w-full max-w-md flex-1 items-center justify-center p-4">
      <Card class="w-full space-y-4 p-6 text-center">
        <span
          class="inline-flex items-center rounded-full border border-border bg-muted px-3 py-1 text-xs font-semibold text-muted-foreground tabular-nums"
        >
          {t('live.court', { n: courtNumber })}
        </span>
        <h1 class="text-xl font-bold text-foreground">{session.title}</h1>
        <p class="text-sm text-muted-foreground">{t('umpire.err_session_ended')}</p>
        <Button
          class="w-full"
          onclick={() => app.navigate(`/leaderboard/session/${encodeURIComponent(sessionId)}`)}
        >
          {t('umpire.view_leaderboard')}
        </Button>
      </Card>
    </main>
  </div>
{:else if !isUnlocked && session}
  <!-- FOCUSED PIN UNLOCK & COURT PICKER -->
  <div class="flex min-h-dvh flex-col bg-background text-foreground">
    <header class="flex h-14 items-center justify-between border-b border-border bg-card px-4">
      <div class="flex min-w-0 items-center gap-2">
        <button
          type="button"
          aria-label={t('common.back')}
          class="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-sm text-foreground hover:bg-muted"
          onclick={() => app.navigate('/')}
        >
          <ArrowLeft size={20} strokeWidth={1.75} />
        </button>
        <span class="truncate text-base font-bold tracking-tight">{t('app.name')}</span>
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

    <main class="mx-auto w-full max-w-md flex-1 space-y-5 px-4 py-5">
      <!-- Tier 1: Court Identity & Quick Switcher -->
      <div class="space-y-2 text-center">
        <span
          class="inline-flex items-center gap-1.5 rounded-full border border-primary-border bg-primary-soft px-3.5 py-1 text-sm font-bold text-primary-ink tabular-nums"
        >
          {t('live.court', { n: courtNumber })}
        </span>
        <h1 class="line-clamp-2 text-[22px] font-bold leading-snug tracking-tight text-foreground">
          {session.title}
        </h1>
      </div>

      {#if session.courtCount > 1}
        <div class="space-y-1.5 text-center">
          <p class="text-xs font-medium text-muted-foreground">{t('umpire.select_court')}</p>
          <div class="flex flex-wrap items-center justify-center gap-2">
            {#each courtNumbers as num (num)}
              <button
                type="button"
                class={cn(
                  'min-h-[44px] min-w-[48px] rounded-lg px-3 text-sm font-semibold tabular-nums transition-colors',
                  num === courtNumber
                    ? 'bg-primary text-primary-foreground'
                    : 'border border-border bg-card text-foreground hover:bg-muted',
                )}
                aria-current={num === courtNumber ? 'page' : undefined}
                onclick={() => {
                  if (num !== courtNumber) {
                    app.navigate(`/umpire/${encodeURIComponent(sessionId)}/court/${num}`);
                  }
                }}
              >
                {t('live.court', { n: num })}
              </button>
            {/each}
          </div>
        </div>
      {/if}

      <!-- Tier 2: PIN Entry or Disabled / Rate-Limited Guards -->
      {#if !session.umpireEnabled}
        <div class="space-y-3">
          <Alert variant="warning">
            <AlertTriangle size={18} class="mt-0.5 shrink-0" />
            <p>{t('umpire.err_disabled')}</p>
          </Alert>
          <Button
            variant="outline"
            class="w-full"
            onclick={() => void fetchScoreboard(sessionId, courtNumber, false)}
          >
            {t('common.retry')}
          </Button>
        </div>
      {:else if rateLimitedMinutes !== null}
        <Alert variant="destructive">
          <AlertTriangle size={18} class="mt-0.5 shrink-0" />
          <p>{t('umpire.err_rate_limited', { minutes: rateLimitedMinutes })}</p>
        </Alert>
      {:else}
        <div class="space-y-4">
          {#if pinError}
            <Alert variant="destructive">
              <AlertTriangle size={18} class="mt-0.5 shrink-0" />
              <p>{pinError}</p>
            </Alert>
          {/if}

          <!-- 6-slot PIN indicator -->
          <div
            class="flex h-12 items-center justify-center gap-3 rounded-xl border border-border bg-card px-4"
            aria-label={t('umpire.pin_digits_aria')}
            data-testid="umpire-pin-dots"
          >
            {#each [0, 1, 2, 3, 4, 5] as slotIdx (slotIdx)}
              <span
                class={cn(
                  'h-3.5 w-3.5 rounded-full border transition-colors',
                  slotIdx < pin.length
                    ? 'border-primary bg-primary'
                    : 'border-border bg-muted/60',
                )}
              ></span>
            {/each}
          </div>

          <!-- 3x4 Tactile Numeric Keypad -->
          <div class="grid grid-cols-3 gap-2.5">
            {#each ['1', '2', '3', '4', '5', '6', '7', '8', '9'] as digit (digit)}
              <button
                type="button"
                disabled={unlockBusy}
                data-testid={`pin-key-${digit}`}
                class="h-14 rounded-xl border border-border bg-card text-xl font-semibold text-foreground tabular-nums transition-colors hover:bg-muted active:bg-primary-soft disabled:opacity-50"
                onclick={() => pressPinDigit(digit)}
              >
                {digit}
              </button>
            {/each}
            <button
              type="button"
              disabled={unlockBusy || pin.length === 0}
              class="h-14 rounded-xl border border-border bg-muted text-sm font-semibold text-foreground transition-colors hover:bg-border/60 disabled:opacity-40"
              onclick={clearPin}
            >
              {t('umpire.clear_pin')}
            </button>
            <button
              type="button"
              disabled={unlockBusy}
              data-testid="pin-key-0"
              class="h-14 rounded-xl border border-border bg-card text-xl font-semibold text-foreground tabular-nums transition-colors hover:bg-muted active:bg-primary-soft disabled:opacity-50"
              onclick={() => pressPinDigit('0')}
            >
              0
            </button>
            <button
              type="button"
              disabled={unlockBusy || pin.length === 0}
              aria-label={t('common.delete')}
              class="flex h-14 items-center justify-center rounded-xl border border-border bg-muted text-foreground transition-colors hover:bg-border/60 disabled:opacity-40"
              onclick={backspacePin}
            >
              <Delete size={20} strokeWidth={1.75} />
            </button>
          </div>

          <Button
            class="h-12 w-full"
            disabled={unlockBusy || pin.length < 4}
            data-testid="umpire-unlock-submit"
            onclick={() => void submitUnlock()}
          >
            {unlockBusy ? t('auth.checking') : t('umpire.unlock_cta', { n: courtNumber })}
          </Button>
        </div>
      {/if}

      <!-- Tier 3: Read-Only Escape Hatch -->
      <div class="flex justify-center pt-1">
        <button
          type="button"
          class="inline-flex min-h-[44px] items-center gap-2 rounded-sm px-3 text-sm font-medium text-muted-foreground transition-colors hover:text-foreground"
          onclick={() =>
            app.navigate(`/scoreboard/${encodeURIComponent(sessionId)}/court/${courtNumber}`)}
        >
          <Monitor size={16} strokeWidth={1.75} />
          <span>{t('umpire.open_scoreboard')}</span>
        </button>
      </div>
    </main>
  </div>
{:else if session}
  <!-- UNLOCKED FULL-SCREEN UMPIRE SCOREBOARD -->
  <div
    class="fixed inset-0 flex flex-col overflow-hidden bg-[#0F172A] text-white"
    style="touch-action: manipulation; user-select: none; -webkit-tap-highlight-color: transparent;"
  >
    <!-- Portrait Orientation Guard Overlay -->
    {#if isPortrait && !allowPortrait}
      <div
        class="fixed inset-0 z-40 flex flex-col items-center justify-center overflow-x-hidden bg-slate-950/95 px-6 text-center text-white"
        data-testid="portrait-rotate-overlay"
      >
        <div class="relative mb-5 flex h-16 w-16 items-center justify-center text-[#B8E635]">
          <Smartphone size={44} strokeWidth={1.75} class="-rotate-12" />
          <RotateCw size={22} strokeWidth={2} class="absolute -right-1 -top-1" />
        </div>
        <h1 class="text-xl font-bold tracking-tight">{t('umpire.rotate_title')}</h1>
        <p class="mt-2 max-w-xs text-sm leading-5 text-slate-300">{t('umpire.rotate_desc')}</p>
        <div class="mt-6 flex w-full max-w-xs flex-col items-stretch gap-2.5">
          {#if fullscreenSupported}
            <button
              type="button"
              data-testid="portrait-fullscreen-btn"
              class="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-sm bg-[#B8E635] px-5 text-sm font-bold text-[#0F172A] transition-colors hover:bg-[#a9d72b]"
              onclick={() => void enterLandscapeFullscreen()}
            >
              <Maximize2 size={18} strokeWidth={2} />
              <span>{t('umpire.rotate_fullscreen_cta')}</span>
            </button>
          {/if}
          <button
            type="button"
            data-testid="continue-portrait-btn"
            class="inline-flex min-h-11 w-full items-center justify-center rounded-sm border border-white/25 bg-white/5 px-5 text-sm font-semibold text-white transition-colors hover:bg-white/15"
            onclick={() => (allowPortrait = true)}
          >
            {t('umpire.continue_portrait')}
          </button>
        </div>
      </div>
    {/if}

    <!-- Portrait Top Bar (prevents pill overlap on small stacked layout) -->
    {#if isPortrait}
      <div
        class="flex h-12 shrink-0 items-center justify-between gap-2 border-b border-white/15 bg-slate-950/90 px-3 text-xs font-semibold tabular-nums"
      >
        <span class="truncate text-white">
          {t('live.court', { n: courtNumber })}
          {#if match}
            · {t('live.round', { n: match.roundNumber })}
          {/if}
        </span>
        <div class="flex shrink-0 items-center gap-2 text-white/85">
          {#if elapsedSeconds !== null}
            <span>{formatDuration(elapsedSeconds)}</span>
            <span class="text-white/35" aria-hidden="true">|</span>
          {/if}
          <span>
            {isTotalMode
              ? t('umpire.target_total', { n: session.targetScore })
              : t('umpire.target_to', { n: session.targetScore })}
          </span>
        </div>
      </div>
    {/if}

    <!-- Main Court Area -->
    <div class="relative flex min-h-0 flex-1 flex-col">
      <!-- Landscape Floating Top Pill -->
      {#if !isPortrait && match}
        <div
          class="pointer-events-none absolute left-1/2 top-2.5 z-30 flex -translate-x-1/2 items-center gap-2 rounded-full border border-white/20 bg-slate-950/75 px-3.5 py-1 text-xs font-semibold text-white tabular-nums backdrop-blur-sm"
        >
          <span>{t('live.court', { n: courtNumber })}</span>
          <span class="text-white/40" aria-hidden="true">·</span>
          <span>{t('live.round', { n: match.roundNumber })}</span>
          {#if elapsedSeconds !== null}
            <span class="text-white/40" aria-hidden="true">|</span>
            <span data-testid="umpire-timer">{formatDuration(elapsedSeconds)}</span>
          {/if}
          <span class="text-white/40" aria-hidden="true">|</span>
          <span>
            {isTotalMode
              ? t('umpire.target_total', { n: session.targetScore })
              : t('umpire.target_to', { n: session.targetScore })}
          </span>
        </div>
      {/if}

      {#if isPendingMatch && match && localDetail && liveState}
        <BadmintonCourtBoard
          interactive={true}
          portrait={isPortrait}
          format={session.format}
          matchStatus="pending"
          teamA={match.teamA}
          teamB={match.teamB}
          {liveState}
          canAdjustInitial={localDetail.rallyHistory.length === 0}
          disabled={finishing}
          onPoint={handlePoint}
          onSwapPartners={handleSwapPartners}
          onToggleInitialServer={handleToggleInitialServer}
          onSwapSides={handleSwapSides}
        />
      {:else if match && match.status === 'completed' && liveState}
        <div class="relative flex min-h-0 flex-1 flex-col">
          <BadmintonCourtBoard
            interactive={false}
            portrait={isPortrait}
            format={session.format}
            matchStatus="completed"
            teamA={match.teamA}
            teamB={match.teamB}
            {liveState}
          />
          <div
            class="pointer-events-none absolute inset-x-4 top-1/2 z-30 flex -translate-y-1/2 flex-col items-center gap-2 text-center"
          >
            <div
              class="rounded-full border border-white/25 bg-slate-950/85 px-5 py-2 text-sm font-bold text-white shadow-lg backdrop-blur-sm sm:text-base"
            >
              {completedWinnerBanner}
            </div>
            <div
              class="rounded-full bg-slate-950/75 px-4 py-1 text-xs font-medium text-slate-200 backdrop-blur-sm"
            >
              {t('scoreboard.waiting_next', { n: courtNumber })}
            </div>
          </div>
        </div>
      {:else}
        <div class="flex flex-1 flex-col items-center justify-center gap-3 px-6 text-center">
          <span
            class="inline-flex items-center rounded-full border border-white/20 bg-white/10 px-3.5 py-1 text-xs font-bold text-white tabular-nums"
          >
            {t('live.court', { n: courtNumber })}
          </span>
          <h1 class="text-xl font-bold text-white">{t('scoreboard.waiting_title')}</h1>
          <p class="max-w-sm text-sm text-slate-300">
            {t('scoreboard.waiting_desc', { n: courtNumber })}
          </p>
        </div>
      {/if}
    </div>

    <!-- Compact Bottom Utility Bar (56px + safe-area-inset-bottom) -->
    <div
      class="flex min-h-[56px] shrink-0 items-center justify-between gap-1.5 border-t border-white/15 bg-[#0F172A] px-1.5 pb-[env(safe-area-inset-bottom)] sm:gap-2 sm:px-4"
    >
      <!-- Left Status Slot (hidden in portrait unless offline/syncing to guarantee 0px overflow) -->
      <div
        class={cn(
          'min-w-0 items-center gap-2 text-xs font-semibold tabular-nums sm:text-sm',
          isPortrait && syncStatus === 'idle' ? 'hidden' : 'flex',
        )}
      >
        {#if !isPortrait}
          <span class="truncate text-white/90">{t('live.court', { n: courtNumber })}</span>
        {/if}
        {#if syncStatus === 'offline'}
          <span class="inline-flex min-w-0 items-center gap-1 text-amber-300">
            <WifiOff size={14} strokeWidth={2} class="shrink-0" />
            <span class="truncate">{t('umpire.offline_retrying')}</span>
          </span>
        {:else if showSyncingLabel}
          <span class="truncate text-slate-300">{t('umpire.syncing')}</span>
        {/if}
      </div>

      <!-- Right Action Controls (all >= 44x44px) -->
      <div
        class={cn(
          'flex shrink-0 items-center gap-1 sm:gap-2',
          isPortrait && syncStatus === 'idle' && 'w-full justify-between',
        )}
      >
        <button
          type="button"
          disabled={!isPendingMatch || finishing}
          aria-label={isTimerRunning ? t('umpire.timer_pause') : t('umpire.timer_start')}
          title={isTimerRunning ? t('umpire.timer_pause') : t('umpire.timer_start')}
          data-testid="umpire-timer-btn"
          class="inline-flex min-h-11 min-w-11 items-center justify-center rounded-lg text-slate-100 transition-colors hover:bg-white/10 disabled:opacity-40"
          onclick={handleToggleTimer}
        >
          {#if isTimerRunning}
            <Pause size={20} strokeWidth={1.75} />
          {:else}
            <Play size={20} strokeWidth={1.75} />
          {/if}
        </button>

        <button
          type="button"
          disabled={!isPendingMatch}
          aria-label={t('umpire.rally_history')}
          title={t('umpire.rally_history')}
          data-testid="umpire-rally-btn"
          class="inline-flex min-h-11 min-w-11 items-center justify-center rounded-lg text-slate-100 transition-colors hover:bg-white/10 disabled:opacity-40"
          onclick={() => (rallyOpen = true)}
        >
          <ListOrdered size={20} strokeWidth={1.75} />
        </button>

        <button
          type="button"
          disabled={!isPendingMatch || finishing || !localDetail || localDetail.rallyHistory.length === 0}
          aria-label={t('umpire.undo')}
          title={t('umpire.undo')}
          data-testid="umpire-undo-btn"
          class="inline-flex min-h-11 min-w-11 items-center justify-center gap-1.5 rounded-lg px-1.5 text-slate-100 transition-colors hover:bg-white/10 disabled:opacity-40 sm:px-2"
          onclick={handleUndo}
        >
          <Undo2 size={20} strokeWidth={1.75} />
          {#if !isPortrait}
            <span class="hidden text-sm font-semibold sm:inline">{t('umpire.undo')}</span>
          {/if}
        </button>

        <button
          type="button"
          disabled={!isPendingMatch || finishing}
          aria-label={t('umpire.finish')}
          title={t('umpire.finish')}
          data-testid="umpire-finish-btn"
          class={cn(
            'inline-flex min-h-11 min-w-11 items-center justify-center gap-1.5 rounded-lg text-sm font-semibold transition-colors disabled:opacity-40',
            isPortrait ? 'px-2' : 'px-3',
            isFinishReady
              ? 'bg-[#B8E635] font-bold text-[#0F172A] hover:bg-[#a9d72b]'
              : 'bg-white/15 text-white hover:bg-white/25',
          )}
          onclick={openFinishDialog}
        >
          <CheckCircle2 size={18} strokeWidth={2} />
          {#if !isPortrait}
            <span>{t('umpire.finish')}</span>
          {/if}
        </button>

        {#if fullscreenSupported}
          <button
            type="button"
            aria-label={isFullscreen ? t('umpire.exit_fullscreen') : t('umpire.enter_fullscreen')}
            title={isFullscreen ? t('umpire.exit_fullscreen') : t('umpire.enter_fullscreen')}
            data-testid="umpire-fullscreen-btn"
            class="inline-flex min-h-11 min-w-11 items-center justify-center rounded-lg text-slate-100 transition-colors hover:bg-white/10"
            onclick={() => void toggleLandscapeFullscreen()}
          >
            {#if isFullscreen}
              <Minimize2 size={19} strokeWidth={1.75} />
            {:else}
              <Maximize2 size={19} strokeWidth={1.75} />
            {/if}
          </button>
        {/if}

        <button
          type="button"
          aria-label={t('umpire.menu_title', { n: courtNumber })}
          title={t('umpire.menu_title', { n: courtNumber })}
          data-testid="umpire-menu-btn"
          class="inline-flex min-h-11 min-w-11 items-center justify-center rounded-lg text-slate-100 transition-colors hover:bg-white/10"
          onclick={() => (menuOpen = true)}
        >
          <Lock size={19} strokeWidth={1.75} />
        </button>
      </div>
    </div>
  </div>

  <!-- Rally History Sheet -->
  <Sheet open={rallyOpen} title={t('umpire.rally_history')} onClose={() => (rallyOpen = false)}>
    {#if rallyEntries.length === 0}
      <p class="py-4 text-center text-sm text-muted-foreground">{t('umpire.rally_empty')}</p>
    {:else}
      <div class="divide-y divide-border rounded-lg border border-border bg-card">
        {#each rallyEntries as item (item.index)}
          <div class="flex min-h-[48px] items-center justify-between gap-3 px-3.5 py-2.5 text-sm">
            <span class="shrink-0 text-xs font-semibold text-muted-foreground tabular-nums">
              {t('umpire.rally_item', { n: item.index })}
            </span>
            <span class="min-w-0 flex-1 truncate font-medium text-foreground">
              {item.winnerNames}
            </span>
            <span class="shrink-0 rounded bg-muted px-2 py-0.5 text-xs font-bold text-foreground tabular-nums">
              {item.scoreText}
            </span>
          </div>
        {/each}
      </div>
    {/if}
  </Sheet>

  <!-- Court & Lock Options Sheet -->
  <Sheet
    open={menuOpen}
    title={t('umpire.menu_title', { n: courtNumber })}
    onClose={() => (menuOpen = false)}
  >
    <div class="space-y-4">
      {#if session.courtCount > 1}
        <div class="space-y-2">
          <p class="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            {t('umpire.switch_court')}
          </p>
          <div class="flex flex-wrap gap-2">
            {#each courtNumbers as num (num)}
              <Button
                variant={num === courtNumber ? 'default' : 'outline'}
                size="sm"
                class="h-11 min-w-[48px] tabular-nums"
                onclick={() => {
                  menuOpen = false;
                  if (num !== courtNumber) {
                    app.navigate(`/umpire/${encodeURIComponent(sessionId)}/court/${num}`);
                  }
                }}
              >
                {t('live.court', { n: num })}
              </Button>
            {/each}
          </div>
        </div>
      {/if}

      <div class="space-y-2">
        <Button
          variant="outline"
          class="w-full justify-start"
          onclick={() => void copyScoreboardLink()}
        >
          <Link2 size={16} strokeWidth={1.75} />
          <span>{t('umpire.copy_scoreboard_full')}</span>
        </Button>

        {#if !board?.auth.isHost}
          <Button
            variant="destructive"
            class="w-full justify-start"
            disabled={lockBusy}
            onclick={() => void lockUmpireMode()}
          >
            <Lock size={16} strokeWidth={1.75} />
            <span>{t('umpire.lock_umpire')}</span>
          </Button>
        {/if}
      </div>
    </div>
  </Sheet>

  <!-- Finish Match Confirmation Dialog -->
  {#if finishOpen && liveState && match}
    <div class="fixed inset-0 z-[60] flex items-center justify-center p-4">
      <button
        type="button"
        aria-label={t('common.close')}
        class="fixed inset-0 bg-[#0F172A]/65"
        onclick={() => !finishing && (finishOpen = false)}
      ></button>

      <div
        role="alertdialog"
        aria-modal="true"
        aria-label={t('umpire.finish_title')}
        class="relative z-10 w-full max-w-sm rounded-xl bg-card p-5 text-foreground shadow-2xl"
      >
        <h2 class="text-lg font-semibold text-foreground">{t('umpire.finish_title')}</h2>
        <p class="mt-1.5 text-sm leading-5 text-muted-foreground">{t('umpire.finish_desc')}</p>

        <!-- Final Score Summary -->
        <div class="mt-4 rounded-xl bg-muted p-4 text-center">
          <div class="text-3xl font-extrabold tracking-tight text-foreground tabular-nums">
            {liveState.scoreA} – {liveState.scoreB}
          </div>
          <p class="mt-1.5 text-xs font-semibold text-muted-foreground">
            {#if liveState.scoreA > liveState.scoreB}
              {t('score.result_win', { team: teamANames, score: `${liveState.scoreA}–${liveState.scoreB}` })}
            {:else if liveState.scoreB > liveState.scoreA}
              {t('score.result_win', { team: teamBNames, score: `${liveState.scoreB}–${liveState.scoreA}` })}
            {:else}
              {t('score.result_draw', { score: `${liveState.scoreA}–${liveState.scoreB}` })}
            {/if}
          </p>
        </div>

        {#if finishHasStandardTie}
          <Alert variant="destructive" class="mt-3">
            <AlertTriangle size={16} class="mt-0.5 shrink-0" />
            <p>{t('umpire.err_tie_standard')}</p>
          </Alert>
        {:else if finishNeedsOverride}
          <div class="mt-3 space-y-2 rounded-lg border border-warning-border bg-warning-soft p-3 text-xs text-warning-foreground">
            <p class="font-medium">{t('score.must_sum', { total: session.targetScore })}</p>
            <label class="flex min-h-[44px] cursor-pointer items-center gap-2 font-semibold">
              <input
                type="checkbox"
                class="h-4 w-4 accent-primary"
                bind:checked={allowAmericanoOverride}
              />
              <span>{t('score.allow_override')}</span>
            </label>
          </div>
        {/if}

        {#if finishError}
          <Alert variant="destructive" class="mt-3">
            <AlertTriangle size={16} class="mt-0.5 shrink-0" />
            <p>{finishError}</p>
          </Alert>
        {/if}

        <div class="mt-5 flex items-center justify-end gap-2">
          <Button
            variant="outline"
            size="sm"
            disabled={finishing}
            onclick={() => (finishOpen = false)}
          >
            {t('umpire.keep_playing')}
          </Button>
          <Button
            size="sm"
            disabled={!canConfirmFinish}
            data-testid="confirm-finish-btn"
            onclick={() => void confirmFinishMatch()}
          >
            {t('umpire.finish_confirm')}
          </Button>
        </div>
      </div>
    </div>
  {/if}
{/if}
