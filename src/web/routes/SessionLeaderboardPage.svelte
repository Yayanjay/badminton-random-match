<script lang="ts">
  import { untrack } from 'svelte';
  import { Link2, Share2, Trophy } from 'lucide-svelte';
  import { api, ApiClientError } from '$lib/api/client';
  import { i18n, t } from '$lib/i18n/index.svelte';
  import { getTourneyFormatShortLabel } from '$lib/scoring-display';
  import { app } from '$lib/stores/app.svelte';
  import { cn, copyTextToClipboard, formatDate, getSessionLeaderboardUrl } from '$lib/utils';
  import type { SessionSnapshotDto } from '$shared/types';
  import Button from '$lib/components/ui/Button.svelte';
  import Card from '$lib/components/ui/Card.svelte';
  import SessionLeaderboardTable from '$lib/components/SessionLeaderboardTable.svelte';
  import ShareRecapSheet from '$lib/components/ShareRecapSheet.svelte';

  interface Props {
    sessionId: string;
  }

  let { sessionId }: Props = $props();

  let snapshot = $state<SessionSnapshotDto | null>(null);
  let loading = $state(true);
  let notFound = $state(false);
  let loadError = $state(false);
  let currentEtag = $state<string | null>(null);

  let shareOpen = $state(false);
  let sharePlayerId = $state<string | null>(null);

  let loadSeq = 0;

  const isActive = $derived(snapshot?.session.status === 'active');
  const hasShareableRecap = $derived(
    Boolean(snapshot?.leaderboard.some((r) => r.gamesPlayed > 0)),
  );

  const headerTitle = $derived.by(() => {
    if (snapshot) return snapshot.session.title;
    if (notFound) return t('lb.session_not_found_title');
    return t('nav.ranking');
  });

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
    } else if (s.scheduleMode === 'mexicano') {
      parts.push(t('mode.mexicano'));
    } else if (s.scheduleMode === 'americano') {
      parts.push(t('mode.americano'));
    }
    parts.push(t(`format.${s.format}`));
    parts.push(formatDate(s.startedAt, i18n.locale));
    return parts.join(' · ');
  });

  async function fetchSession(targetId: string, silent = false) {
    const seq = silent ? loadSeq : ++loadSeq;
    if (!silent) {
      loading = true;
      notFound = false;
      loadError = false;
    }
    try {
      const res = await api.getSession(targetId, silent ? currentEtag : null);
      if (seq !== loadSeq || targetId !== sessionId) return;
      currentEtag = res.etag;
      if (!res.notModified && res.data) {
        snapshot = res.data;
      }
      notFound = false;
      loadError = false;
    } catch (err) {
      if (seq !== loadSeq || targetId !== sessionId) return;
      if (err instanceof ApiClientError && (err.status === 404 || err.code === 'NOT_FOUND')) {
        snapshot = null;
        notFound = true;
        loadError = false;
      } else if (!silent) {
        loadError = true;
        app.handleError(err);
      }
    } finally {
      if (!silent && seq === loadSeq) {
        loading = false;
      }
    }
  }

  // Initial load & reset whenever sessionId changes
  $effect(() => {
    const targetId = sessionId;
    untrack(() => {
      snapshot = null;
      currentEtag = null;
      shareOpen = false;
      sharePlayerId = null;
      void fetchSession(targetId, false);
    });
  });

  // Live ETag polling every 5s ONLY while session status is 'active'; stops automatically when completed
  $effect(() => {
    if (typeof document === 'undefined') return;
    if (!isActive) return;
    const targetId = sessionId;

    const timer = setInterval(() => {
      if (document.hidden) return;
      void fetchSession(targetId, true);
    }, 5000);

    const onVisibilityChange = () => {
      if (!document.hidden) {
        void fetchSession(targetId, true);
      }
    };

    document.addEventListener('visibilitychange', onVisibilityChange);

    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  });

  function openShareRecap(playerId?: string) {
    sharePlayerId =
      playerId ?? snapshot?.leaderboard.find((r) => r.gamesPlayed > 0)?.sessionPlayerId ?? null;
    shareOpen = true;
  }

  async function copySessionLink() {
    const ok = await copyTextToClipboard(getSessionLeaderboardUrl(sessionId));
    if (ok) {
      app.toast(t('lb.session_link_copied'), 'success');
    } else {
      app.toast(t('err.generic'), 'error');
    }
  }
</script>

<!-- Minimal standalone header: Session title, status pill, Copy link & ID/EN toggle -->
<header class="sticky top-0 z-30 h-14 border-b border-border bg-card text-foreground">
  <div class="mx-auto flex h-full max-w-2xl items-center justify-between gap-2 px-4 sm:px-5">
    <div class="flex min-w-0 items-center gap-2">
      <h1 class="truncate text-lg font-semibold leading-6 tracking-tight">{headerTitle}</h1>
      {#if snapshot}
        {#if isActive}
          <span
            class="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-success-border bg-success-soft px-2.5 py-0.5 text-xs font-semibold text-success-foreground"
          >
            <span class="h-2 w-2 rounded-full bg-success" aria-hidden="true"></span>
            <span>{t('lb.session_live')}</span>
          </span>
        {:else}
          <span
            class="inline-flex shrink-0 items-center rounded-full border border-border bg-muted px-2.5 py-0.5 text-xs font-semibold text-muted-foreground"
          >
            {t('lb.session_completed')}
          </span>
        {/if}
      {/if}
    </div>

    <div class="flex shrink-0 items-center gap-1.5">
      {#if snapshot}
        <Button
          variant="outline"
          size="sm"
          class="h-11 min-w-[44px] shrink-0 px-2.5 sm:px-3"
          aria-label={t('lb.copy_session_link')}
          title={t('lb.copy_session_link')}
          onclick={() => void copySessionLink()}
        >
          <Link2 size={16} strokeWidth={1.75} />
          <span class="hidden sm:inline">{t('lb.copy_session_link')}</span>
        </Button>
      {/if}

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
    </div>
  </div>
</header>

<main class="mx-auto w-full max-w-2xl flex-1 px-4 pt-4 pb-8 sm:px-5">
  {#if loading}
    <div class="space-y-3">
      <div class="h-11 animate-pulse rounded-md bg-muted"></div>
      <div class="h-44 animate-pulse rounded-lg bg-muted"></div>
    </div>
  {:else if notFound}
    <Card class="p-6 text-center">
      <p class="text-base font-semibold text-foreground">{t('lb.session_not_found_title')}</p>
      <p class="mt-1 text-sm text-muted-foreground">{t('lb.session_not_found_desc')}</p>
    </Card>
  {:else if loadError || !snapshot}
    <Card class="space-y-3 p-6 text-center">
      <p class="text-sm text-muted-foreground">{t('err.generic')}</p>
      <Button
        variant="outline"
        size="sm"
        class="h-11"
        onclick={() => void fetchSession(sessionId, false)}
      >
        {t('common.retry')}
      </Button>
    </Card>
  {:else}
    <div class="space-y-3">
      <!-- Metadata & Actions -->
      <div class="space-y-2">
        <p class="text-xs font-medium text-muted-foreground">{sessionMetaLine}</p>

        {#if snapshot.session.clubId || hasShareableRecap}
          <div class="flex flex-wrap items-center justify-between gap-2">
            <div class="flex min-w-0 flex-wrap items-center gap-2">
              {#if snapshot.session.clubId}
                <a
                  href={`/leaderboard/${encodeURIComponent(snapshot.session.clubId)}`}
                  class="inline-flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-full border border-border bg-card px-3.5 text-xs font-semibold text-foreground transition-colors hover:bg-muted"
                  onclick={(e) => {
                    e.preventDefault();
                    if (snapshot?.session.clubId) {
                      app.navigate(`/leaderboard/${encodeURIComponent(snapshot.session.clubId)}`);
                    }
                  }}
                >
                  <Trophy size={14} strokeWidth={1.75} class="text-primary" />
                  <span>{t('lb.view_club_leaderboard')}</span>
                </a>
              {/if}
            </div>

            {#if hasShareableRecap}
              <Button
                variant="default"
                size="sm"
                class="h-11 shrink-0"
                onclick={() => openShareRecap()}
              >
                <Share2 size={16} strokeWidth={1.75} />
                <span>{t('recap.title')}</span>
              </Button>
            {/if}
          </div>
        {/if}
      </div>

      <!-- Leaderboard or 0-Scored Empty State -->
      {#if !hasShareableRecap}
        <Card class="space-y-1 p-6 text-center">
          <p class="text-sm font-medium text-foreground">{t('lb.empty')}</p>
          <p class="text-xs text-muted-foreground">{t('recap.empty')}</p>
        </Card>
      {:else}
        <SessionLeaderboardTable
          session={snapshot.session}
          leaderboard={snapshot.leaderboard}
          onSharePlayer={(playerId) => openShareRecap(playerId)}
        />
      {/if}
    </div>
  {/if}
</main>

<ShareRecapSheet
  open={shareOpen}
  {snapshot}
  initialPlayerId={sharePlayerId}
  onClose={() => (shareOpen = false)}
/>
