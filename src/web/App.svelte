<script lang="ts">
  import { onMount } from 'svelte';
  import { t } from '$lib/i18n/index.svelte';
  import { app } from '$lib/stores/app.svelte';
  import BottomNav from '$lib/components/BottomNav.svelte';
  import HostPinModal from '$lib/components/HostPinModal.svelte';
  import TopBar from '$lib/components/TopBar.svelte';
  import ConfirmDialog from '$lib/components/ui/ConfirmDialog.svelte';
  import Toaster from '$lib/components/ui/Toaster.svelte';
  import AboutPage from './routes/AboutPage.svelte';
  import BackupPage from './routes/BackupPage.svelte';
  import ClubLeaderboardPage from './routes/ClubLeaderboardPage.svelte';
  import CostSplitterPage from './routes/CostSplitterPage.svelte';
  import HistoryDetailPage from './routes/HistoryDetailPage.svelte';
  import HistoryPage from './routes/HistoryPage.svelte';
  import LivePage from './routes/LivePage.svelte';
  import MorePage from './routes/MorePage.svelte';
  import PlayersPage from './routes/PlayersPage.svelte';
  import RankingPage from './routes/RankingPage.svelte';
  import ScoreboardPage from './routes/ScoreboardPage.svelte';
  import SessionLeaderboardPage from './routes/SessionLeaderboardPage.svelte';
  import UmpirePage from './routes/UmpirePage.svelte';

  onMount(() => {
    app.init();
  });

  const topTitle = $derived.by(() => {
    switch (app.route.name) {
      case 'live':
        return app.activeSnapshot?.session.title || t('app.name');
      case 'ranking':
        return t('nav.ranking');
      case 'players':
        return t('nav.players');
      case 'history':
        return t('nav.history');
      case 'history-detail':
        return t('nav.history');
      case 'cost':
        return t('cost.title');
      case 'more':
        return t('nav.more');
      case 'backup':
        return t('more.backup');
      case 'about':
        return t('more.about');
      case 'club-leaderboard':
      case 'session-leaderboard':
        return t('nav.ranking');
      case 'umpire':
      case 'scoreboard':
        return t('app.name');
    }
  });

  const backFallback = $derived.by(() => {
    switch (app.route.name) {
      case 'history-detail':
        return '/history';
      case 'cost':
        return '/';
      case 'backup':
      case 'about':
        return '/more';
      default:
        return '/';
    }
  });
</script>

<div class="flex min-h-dvh flex-col bg-background text-foreground">
  {#if app.route.name === 'club-leaderboard'}
    <ClubLeaderboardPage clubId={app.route.clubId} />
  {:else if app.route.name === 'session-leaderboard'}
    <SessionLeaderboardPage sessionId={app.route.sessionId} />
  {:else if app.route.name === 'umpire'}
    <UmpirePage sessionId={app.route.sessionId} courtNumber={app.route.courtNumber} />
  {:else if app.route.name === 'scoreboard'}
    <ScoreboardPage sessionId={app.route.sessionId} courtNumber={app.route.courtNumber} />
  {:else}
    <TopBar title={topTitle} showBack={!app.isTopLevelRoute} {backFallback} />

    <main
      class="mx-auto w-full max-w-2xl flex-1 px-4 pt-4 sm:px-5"
      class:pb-24={app.isTopLevelRoute}
      class:pb-8={!app.isTopLevelRoute}
    >
      {#if app.route.name === 'live'}
        <LivePage />
      {:else if app.route.name === 'ranking'}
        <RankingPage />
      {:else if app.route.name === 'players'}
        <PlayersPage initialSubtab={app.route.subtab ?? 'roster'} />
      {:else if app.route.name === 'history'}
        <HistoryPage />
      {:else if app.route.name === 'history-detail'}
        <HistoryDetailPage sessionId={app.route.sessionId} />
      {:else if app.route.name === 'cost'}
        <CostSplitterPage sessionId={app.route.sessionId} />
      {:else if app.route.name === 'more'}
        <MorePage />
      {:else if app.route.name === 'backup'}
        <BackupPage />
      {:else if app.route.name === 'about'}
        <AboutPage />
      {/if}
    </main>

    <BottomNav />
    <HostPinModal />

    <ConfirmDialog
      open={app.lockConfirmOpen}
      title={t('lock.lock_confirm')}
      description={t('lock.lock_desc')}
      confirmLabel={t('lock.lock_action')}
      onConfirm={() => void app.lockHost()}
      onCancel={() => (app.lockConfirmOpen = false)}
    />
  {/if}

  <Toaster />
</div>
