<script lang="ts">
  import { untrack } from 'svelte';
  import { Share2 } from 'lucide-svelte';
  import { api } from '$lib/api/client';
  import { i18n, t } from '$lib/i18n/index.svelte';
  import { getTourneyFormatShortLabel } from '$lib/scoring-display';
  import { app } from '$lib/stores/app.svelte';
  import { cn, formatDate } from '$lib/utils';
  import type {
    AllTimeLeaderboardEntry,
    ClubDto,
    SessionFormat,
    SessionListItemDto,
    SessionSnapshotDto,
    Sport,
  } from '$shared/types';
  import Button from '$lib/components/ui/Button.svelte';
  import Card from '$lib/components/ui/Card.svelte';
  import SegmentedControl from '$lib/components/ui/SegmentedControl.svelte';
  import Select from '$lib/components/ui/Select.svelte';
  import ShareRecapSheet from '$lib/components/ShareRecapSheet.svelte';

  interface Props {
    clubId: string;
  }

  interface ClubSessionItem {
    id: string;
    title: string;
    startedAt: string;
    sport: Sport;
    format: SessionFormat;
    isLive: boolean;
  }

  let { clubId }: Props = $props();

  let tab = $state<'alltime' | 'session'>('alltime');
  let sportFilter = $state<Sport>('badminton');
  let sportManuallySet = $state(false);
  let formatFilter = $state<'all' | SessionFormat>('all');
  let expandedId = $state<string | null>(null);

  let club = $state<ClubDto | null>(null);
  let loadingClub = $state(true);
  let allTimeRows = $state<AllTimeLeaderboardEntry[]>([]);
  let loadingAllTime = $state(true);

  let recentSessions = $state<SessionListItemDto[]>([]);
  let loadingSessionsList = $state(true);
  let selectedSessionId = $state<string>('');
  let selectedPastSnapshot = $state<SessionSnapshotDto | null>(null);
  let loadingSession = $state(false);
  let sessionLoadError = $state(false);

  let shareSheetOpen = $state(false);
  let sharePlayerId = $state<string | null>(null);

  let clubLoadSeq = 0;
  let statsLoadSeq = 0;
  let sessionsListSeq = 0;
  let sessionLoadSeq = 0;

  // Strict club isolation: never expose another club's active session
  const clubSession = $derived(
    app.activeSnapshot?.session.clubId === clubId ? app.activeSnapshot : null,
  );
  const activeClubSessionId = $derived(clubSession?.session.id ?? null);
  const hasActiveClubSession = $derived(clubSession !== null);

  // Unified recent club sessions list (max 5): live session first, then newest completed sessions
  const clubSessions = $derived.by<ClubSessionItem[]>(() => {
    const items: ClubSessionItem[] = [];
    if (clubSession) {
      items.push({
        id: clubSession.session.id,
        title: clubSession.session.title,
        startedAt: clubSession.session.startedAt,
        sport: clubSession.session.sport ?? 'badminton',
        format: clubSession.session.format,
        isLive: true,
      });
    }
    for (const s of recentSessions) {
      if (s.clubId !== clubId) continue;
      if (clubSession && s.id === clubSession.session.id) continue;
      items.push({
        id: s.id,
        title: s.title,
        startedAt: s.startedAt,
        sport: s.sport ?? 'badminton',
        format: s.format,
        isLive: false,
      });
      if (items.length >= 5) break;
    }
    return items.slice(0, 5);
  });

  const selectedSessionItem = $derived(
    clubSessions.find((s) => s.id === selectedSessionId) ?? null,
  );

  const sessionSelectOptions = $derived(
    clubSessions.map((s) => {
      const sportLabel = t(`sport.${s.sport}`);
      const dateStr = formatDate(s.startedAt, i18n.locale);
      return {
        value: s.id,
        label: s.title,
        meta: s.isLive
          ? `${t('nav.live')} · ${sportLabel} · ${dateStr}`
          : `${sportLabel} · ${dateStr}`,
      };
    }),
  );

  const displayedSnapshot = $derived.by<SessionSnapshotDto | null>(() => {
    if (!selectedSessionId) return null;
    if (clubSession && selectedSessionId === clubSession.session.id) {
      return clubSession;
    }
    if (
      selectedPastSnapshot &&
      selectedPastSnapshot.session.id === selectedSessionId &&
      selectedPastSnapshot.session.clubId === clubId
    ) {
      return selectedPastSnapshot;
    }
    return null;
  });

  const displayedSport = $derived<Sport>(displayedSnapshot?.session.sport ?? 'badminton');
  const isSessionTourney = $derived(displayedSnapshot?.session.scoringMode === 'padel_tournament');
  const isSessionPointsMode = $derived(
    !isSessionTourney &&
      (displayedSnapshot?.session.scheduleMode === 'americano' ||
        displayedSnapshot?.session.scheduleMode === 'mexicano'),
  );
  const showSessionDraws = $derived(
    displayedSport === 'padel' || Boolean(displayedSnapshot?.leaderboard.some((r) => r.draws > 0)),
  );
  const hasShareableRecap = $derived(
    Boolean(displayedSnapshot?.leaderboard.some((r) => r.gamesPlayed > 0)),
  );

  const sessionHeaderMeta = $derived.by(() => {
    if (!displayedSnapshot) return '';
    const s = displayedSnapshot.session;
    const parts: string[] = [t(`sport.${s.sport ?? 'badminton'}`)];
    if (s.scoringMode === 'padel_tournament') {
      const fmtShort = getTourneyFormatShortLabel(s);
      if (fmtShort) parts.push(fmtShort);
    } else {
      parts.push(t(`format.${s.format}`));
    }
    parts.push(formatDate(s.startedAt, i18n.locale));
    return parts.join(' · ');
  });

  const showAllTimeDraws = $derived(
    sportFilter === 'padel' || allTimeRows.some((r) => r.draws > 0),
  );
  const hasAllTimeTourney = $derived(
    sportFilter === 'padel' &&
      allTimeRows.some((r) => (r.setsWon ?? 0) > 0 || (r.setsLost ?? 0) > 0),
  );

  const headerTitle = $derived.by(() => {
    if (club) return club.name;
    if (!loadingClub) return t('lb.club_not_found_title');
    return t('nav.ranking');
  });

  async function loadClubMetadata(targetClubId: string) {
    const seq = ++clubLoadSeq;
    loadingClub = true;
    club = null;
    try {
      const res = await api.listClubs();
      if (seq !== clubLoadSeq) return;
      const found = res.clubs.find((c) => c.id === targetClubId) ?? null;
      club = found;
      if (found && !sportManuallySet) {
        sportFilter = found.defaultSport ?? 'badminton';
      }
    } catch (err) {
      if (seq !== clubLoadSeq) return;
      app.handleError(err);
    } finally {
      if (seq === clubLoadSeq) {
        loadingClub = false;
      }
    }
  }

  async function loadClubSessions(targetClubId: string) {
    const seq = ++sessionsListSeq;
    loadingSessionsList = true;
    try {
      const res = await api.listSessions({ clubId: targetClubId, limit: 5 });
      if (seq !== sessionsListSeq) return;
      recentSessions = res.sessions.filter((s) => s.clubId === targetClubId);
    } catch (err) {
      if (seq !== sessionsListSeq) return;
      recentSessions = [];
      app.handleError(err);
    } finally {
      if (seq === sessionsListSeq) {
        loadingSessionsList = false;
      }
    }
  }

  async function loadPastSession(targetSessionId: string, targetClubId: string) {
    const seq = ++sessionLoadSeq;
    loadingSession = true;
    sessionLoadError = false;
    try {
      const res = await api.getSession(targetSessionId);
      if (seq !== sessionLoadSeq) return;
      if (res.data && res.data.session.clubId === targetClubId) {
        selectedPastSnapshot = res.data;
      } else {
        selectedPastSnapshot = null;
        sessionLoadError = true;
      }
    } catch (err) {
      if (seq !== sessionLoadSeq) return;
      selectedPastSnapshot = null;
      sessionLoadError = true;
      app.handleError(err);
    } finally {
      if (seq === sessionLoadSeq) {
        loadingSession = false;
      }
    }
  }

  async function loadAllTime(
    targetClubId: string,
    targetFormat: 'all' | SessionFormat,
    targetSport: Sport,
    silent = false,
  ) {
    const seq = ++statsLoadSeq;
    if (!silent) {
      loadingAllTime = true;
    }
    try {
      const res = await api.getAllTimeLeaderboard({
        clubId: targetClubId,
        format: targetFormat,
        sport: targetSport,
      });
      if (seq !== statsLoadSeq) return;
      allTimeRows = res.leaderboard;
    } catch (err) {
      if (seq !== statsLoadSeq) return;
      if (!silent) {
        app.handleError(err);
      }
    } finally {
      if (seq === statsLoadSeq) {
        loadingAllTime = false;
      }
    }
  }

  // Reset per-club state and load club metadata + recent sessions whenever clubId changes
  $effect(() => {
    const currentClubId = clubId;
    untrack(() => {
      expandedId = null;
      sportManuallySet = false;
      selectedSessionId = '';
      selectedPastSnapshot = null;
      recentSessions = [];
      shareSheetOpen = false;
      sharePlayerId = null;
      sessionLoadSeq += 1;
      loadingSession = false;
      sessionLoadError = false;
      void loadClubMetadata(currentClubId);
      void loadClubSessions(currentClubId);
    });
  });

  // Auto-select priority: live session first, else newest completed session.
  // Never overwrite a valid manual selection when app.activeSnapshot refreshes in the background.
  $effect(() => {
    const items = clubSessions;
    if (items.length === 0) {
      if (selectedSessionId !== '') {
        selectedSessionId = '';
      }
      return;
    }
    if (!selectedSessionId || !items.some((s) => s.id === selectedSessionId)) {
      selectedSessionId = items[0]!.id;
    }
  });

  // Load selected past session snapshot (skip network fetch when viewing the active live session)
  $effect(() => {
    const currentClubId = clubId;
    const currentId = selectedSessionId;
    const activeId = activeClubSessionId;

    if (!currentId) {
      sessionLoadSeq += 1;
      loadingSession = false;
      sessionLoadError = false;
      selectedPastSnapshot = null;
      return;
    }

    if (activeId && currentId === activeId) {
      sessionLoadSeq += 1;
      loadingSession = false;
      sessionLoadError = false;
      return;
    }

    void loadPastSession(currentId, currentClubId);
  });

  // Load All-Time leaderboard once club metadata resolves, or when clubId / formatFilter / sportFilter changes
  $effect(() => {
    if (loadingClub || !club) return;
    const currentClubId = clubId;
    const currentFormat = formatFilter;
    const currentSport = sportFilter;
    void loadAllTime(currentClubId, currentFormat, currentSport, false);
  });

  // Auto-refresh All-Time leaderboard every 15s while visible + on visibilitychange (preserves sportFilter)
  $effect(() => {
    if (typeof document === 'undefined') return;
    if (tab !== 'alltime' || loadingClub || !club) return;

    const currentClubId = clubId;
    const currentFormat = formatFilter;
    const currentSport = sportFilter;

    const intervalId = setInterval(() => {
      if (document.visibilityState === 'visible') {
        void loadAllTime(currentClubId, currentFormat, currentSport, true);
      }
    }, 15_000);

    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        void loadAllTime(currentClubId, currentFormat, currentSport, true);
      }
    };

    document.addEventListener('visibilitychange', onVisibilityChange);

    return () => {
      clearInterval(intervalId);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  });

  function handleSessionChange(nextId: string) {
    selectedSessionId = nextId;
    expandedId = null;
  }

  function handleSportChange(nextSport: Sport) {
    sportFilter = nextSport;
    sportManuallySet = true;
  }

  function openShareRecap(playerId?: string) {
    sharePlayerId =
      playerId ??
      displayedSnapshot?.leaderboard.find((r) => r.gamesPlayed > 0)?.sessionPlayerId ??
      null;
    shareSheetOpen = true;
  }

  function formatDiff(diff: number): string {
    if (diff > 0) return `+${diff}`;
    if (diff < 0) return `−${Math.abs(diff)}`;
    return '0';
  }
</script>

<!-- Minimal standalone 1-screen header: Club name (+ live pill) & ID/EN toggle only -->
<header class="sticky top-0 z-30 h-14 border-b border-border bg-card text-foreground">
  <div class="mx-auto flex h-full max-w-2xl items-center justify-between gap-2 px-4 sm:px-5">
    <div class="flex min-w-0 items-center gap-2">
      <h1 class="truncate text-lg font-semibold leading-6 tracking-tight">{headerTitle}</h1>
      {#if hasActiveClubSession}
        <span
          class="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-success-border bg-success-soft px-2.5 py-0.5 text-xs font-semibold text-success-foreground"
        >
          <span class="h-2 w-2 rounded-full bg-success" aria-hidden="true"></span>
          <span>{t('nav.live')}</span>
        </span>
      {/if}
    </div>

    <div
      role="group"
      aria-label={t('lang.toggle')}
      class="inline-flex h-11 shrink-0 items-center rounded-sm bg-muted p-1"
    >
      <button
        type="button"
        aria-pressed={i18n.locale === 'id'}
        class={cn(
          'h-9 min-w-[38px] rounded-[4px] px-2 text-xs font-semibold transition-colors',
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
          'h-9 min-w-[38px] rounded-[4px] px-2 text-xs font-semibold transition-colors',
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
</header>

<main class="mx-auto w-full max-w-2xl flex-1 px-4 pt-4 pb-8 sm:px-5">
  {#if loadingClub}
    <div class="space-y-3">
      <div class="h-11 animate-pulse rounded-md bg-muted"></div>
      <div class="h-44 animate-pulse rounded-lg bg-muted"></div>
    </div>
  {:else if !club}
    <Card class="p-6 text-center">
      <p class="text-base font-semibold text-foreground">{t('lb.club_not_found_title')}</p>
      <p class="mt-1 text-sm text-muted-foreground">{t('lb.club_not_found_desc')}</p>
    </Card>
  {:else}
    <div class="space-y-4">
      <SegmentedControl
        value={tab}
        options={[
          { value: 'alltime', label: t('lb.all_time') },
          { value: 'session', label: t('lb.tab_session') },
        ]}
        onchange={(v) => (tab = v as 'alltime' | 'session')}
      />

      {#if tab === 'alltime'}
        <div class="space-y-3">
          <SegmentedControl
            ariaLabel={t('lb.filter_sport')}
            value={sportFilter}
            options={[
              { value: 'badminton', label: t('sport.badminton') },
              { value: 'padel', label: t('sport.padel') },
            ]}
            onchange={(v) => handleSportChange(v as Sport)}
          />

          <SegmentedControl
            value={formatFilter}
            options={[
              { value: 'all', label: t('hist.all') },
              { value: 'doubles', label: t('format.doubles') },
              { value: 'singles', label: t('format.singles') },
            ]}
            onchange={(v) => {
              formatFilter = v as 'all' | SessionFormat;
            }}
          />

          {#if loadingAllTime}
            <div class="h-44 animate-pulse rounded-lg bg-muted"></div>
          {:else if allTimeRows.length === 0}
            <Card class="p-6 text-center">
              <p class="text-sm text-muted-foreground">{t('lb.empty_sport')}</p>
            </Card>
          {:else}
            <Card class="overflow-hidden">
              <table class="w-full border-collapse text-sm">
                <thead>
                  <tr class="border-b border-border bg-muted text-xs font-semibold text-muted-foreground">
                    <th class="w-8 py-2.5 pl-3 text-left">{t('lb.rank')}</th>
                    <th class="py-2.5 text-left">{t('lb.player')}</th>
                    <th class="hidden w-10 py-2.5 text-right min-[420px]:table-cell">
                      {t('lb.sessions')}
                    </th>
                    <th class="w-8 py-2.5 text-right">{t('lb.wins')}</th>
                    {#if showAllTimeDraws}
                      <th class="w-8 py-2.5 text-right">{t('lb.draws')}</th>
                    {/if}
                    <th class="w-8 py-2.5 text-right">{t('lb.losses')}</th>
                    {#if hasAllTimeTourney}
                      <th class="hidden w-12 py-2.5 text-right min-[380px]:table-cell">
                        {t('lb.sets_diff')}
                      </th>
                      <th class="w-14 py-2.5 pr-3 text-right">{t('lb.games_diff')}</th>
                    {:else}
                      <th class="w-12 py-2.5 pr-3 text-right">{t('lb.diff')}</th>
                    {/if}
                  </tr>
                </thead>
                <tbody class="divide-y divide-border">
                  {#each allTimeRows as row, idx (row.playerId)}
                    {@const rowSetDiff = row.setDiff ?? 0}
                    {@const rowGameDiff = row.gameDiff ?? 0}
                    <tr class="min-h-[52px]">
                      <td
                        class={cn(
                          'py-3.5 pl-3 font-bold tabular-nums',
                          idx === 0 ? 'text-primary' : 'text-muted-foreground',
                        )}
                      >
                        {idx + 1}
                      </td>
                      <td class="max-w-0 py-3.5 pr-2 font-semibold text-foreground">
                        <div class="truncate">{row.name}</div>
                        <div class="text-xs font-normal text-muted-foreground tabular-nums">
                          {row.winPct}% · {row.games} {t('lb.played')}
                        </div>
                      </td>
                      <td
                        class="hidden py-3.5 text-right text-muted-foreground tabular-nums min-[420px]:table-cell"
                      >
                        {row.sessions}
                      </td>
                      <td class="py-3.5 text-right font-semibold text-foreground tabular-nums">
                        {row.wins}
                      </td>
                      {#if showAllTimeDraws}
                        <td class="py-3.5 text-right text-muted-foreground tabular-nums">
                          {row.draws}
                        </td>
                      {/if}
                      <td class="py-3.5 text-right text-muted-foreground tabular-nums">
                        {row.losses}
                      </td>
                      {#if hasAllTimeTourney}
                        <td
                          class={cn(
                            'hidden py-3.5 text-right font-semibold tabular-nums min-[380px]:table-cell',
                            rowSetDiff > 0
                              ? 'text-success'
                              : rowSetDiff < 0
                                ? 'text-destructive'
                                : 'text-muted-foreground',
                          )}
                        >
                          {formatDiff(rowSetDiff)}
                        </td>
                        <td
                          class={cn(
                            'py-3.5 pr-3 text-right font-semibold tabular-nums',
                            rowGameDiff > 0
                              ? 'text-success'
                              : rowGameDiff < 0
                                ? 'text-destructive'
                                : 'text-muted-foreground',
                          )}
                        >
                          {formatDiff(rowGameDiff)}
                        </td>
                      {:else}
                        <td
                          class={cn(
                            'py-3.5 pr-3 text-right font-semibold tabular-nums',
                            row.pointDiff > 0
                              ? 'text-success'
                              : row.pointDiff < 0
                                ? 'text-destructive'
                                : 'text-muted-foreground',
                          )}
                        >
                          {formatDiff(row.pointDiff)}
                        </td>
                      {/if}
                    </tr>
                  {/each}
                </tbody>
              </table>
            </Card>
          {/if}

          <div class="space-y-1 text-xs text-muted-foreground">
            {#if sportFilter === 'padel'}
              <p>{t('lb.padel_note')}</p>
              <p>{t('lb.alltime_padel_tourney_note')}</p>
            {:else}
              <p>{t('lb.alltime_note')}</p>
            {/if}
            <p>{t('lb.alltime_linked')}</p>
          </div>
        </div>
      {:else}
        <!-- SESSION TAB — strictly isolated to this clubId (live or up to 5 recent sessions) -->
        {#if loadingSessionsList && clubSessions.length === 0}
          <div class="space-y-3">
            <div class="h-11 animate-pulse rounded-md bg-muted"></div>
            <div class="h-44 animate-pulse rounded-lg bg-muted"></div>
          </div>
        {:else if clubSessions.length === 0}
          <Card class="p-6 text-center">
            <p class="text-sm text-muted-foreground">{t('lb.no_club_sessions')}</p>
          </Card>
        {:else}
          <div class="space-y-3">
            {#if clubSessions.length >= 2}
              <Select
                size="sm"
                class="w-full"
                ariaLabel={t('lb.select_session')}
                value={selectedSessionId}
                options={sessionSelectOptions}
                onchange={handleSessionChange}
              />
            {/if}

            {#if sessionLoadError}
              <Card class="p-6 text-center">
                <p class="text-sm text-muted-foreground">{t('err.generic')}</p>
              </Card>
            {:else if loadingSession || !displayedSnapshot}
              {#if clubSessions.length === 1 && selectedSessionItem}
                <div class="flex min-w-0 items-center gap-2">
                  <p class="truncate text-sm font-semibold text-foreground">
                    {selectedSessionItem.title}
                  </p>
                  {#if selectedSessionItem.isLive}
                    <span
                      class="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-success-border bg-success-soft px-2 py-0.5 text-xs font-semibold text-success-foreground"
                    >
                      <span class="h-1.5 w-1.5 rounded-full bg-success" aria-hidden="true"></span>
                      <span>{t('nav.live')}</span>
                    </span>
                  {:else}
                    <span class="shrink-0 text-xs text-muted-foreground">
                      {t(`sport.${selectedSessionItem.sport}`)} · {formatDate(
                        selectedSessionItem.startedAt,
                        i18n.locale,
                      )}
                    </span>
                  {/if}
                </div>
              {/if}
              <div class="h-44 animate-pulse rounded-lg bg-muted"></div>
            {:else}
              <div class="flex items-center justify-between gap-2">
                <div class="min-w-0 flex-1 space-y-0.5">
                  {#if clubSessions.length === 1}
                    <div class="flex min-w-0 items-center gap-2">
                      <p class="truncate text-sm font-semibold text-foreground">
                        {displayedSnapshot.session.title}
                      </p>
                      {#if selectedSessionItem?.isLive}
                        <span
                          class="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-success-border bg-success-soft px-2 py-0.5 text-xs font-semibold text-success-foreground"
                        >
                          <span class="h-1.5 w-1.5 rounded-full bg-success" aria-hidden="true"></span>
                          <span>{t('nav.live')}</span>
                        </span>
                      {/if}
                    </div>
                    <p class="truncate text-xs text-muted-foreground">
                      {sessionHeaderMeta}
                    </p>
                  {:else}
                    <p class="truncate text-xs font-medium text-muted-foreground">
                      {sessionHeaderMeta}
                    </p>
                  {/if}
                  {#if isSessionPointsMode}
                    <p class="text-xs font-medium text-muted-foreground">{t('lb.americano_note')}</p>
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

              {#if !hasShareableRecap}
                <Card class="space-y-1 p-6 text-center">
                  <p class="text-sm font-medium text-foreground">{t('lb.empty')}</p>
                  <p class="text-xs text-muted-foreground">{t('recap.empty')}</p>
                </Card>
              {:else}
                <Card class="overflow-hidden">
                  <table class="w-full border-collapse text-sm">
                    <thead>
                      <tr class="border-b border-border bg-muted text-xs font-semibold text-muted-foreground">
                        <th class="w-8 py-2.5 pl-3 text-left">{t('lb.rank')}</th>
                        <th class="py-2.5 text-left">{t('lb.player')}</th>
                        {#if isSessionTourney}
                          <th class="w-7 py-2.5 text-right">{t('lb.wins')}</th>
                          <th class="w-7 py-2.5 text-right">{t('lb.draws')}</th>
                          <th class="w-7 py-2.5 text-right">{t('lb.losses')}</th>
                          <th class="w-12 py-2.5 text-right">{t('lb.sets_diff')}</th>
                          <th class="hidden w-14 py-2.5 text-right min-[420px]:table-cell">
                            {t('lb.games_diff')}
                          </th>
                        {:else if isSessionPointsMode}
                          <th class="w-10 py-2.5 text-right">{t('lb.points')}</th>
                          <th class="w-11 py-2.5 text-right">{t('lb.diff')}</th>
                          <th class="w-7 py-2.5 text-right">{t('lb.wins')}</th>
                          {#if showSessionDraws}
                            <th class="w-7 py-2.5 text-right">{t('lb.draws')}</th>
                          {/if}
                        {:else}
                          <th class="w-8 py-2.5 text-right">{t('lb.wins')}</th>
                          {#if showSessionDraws}
                            <th class="w-8 py-2.5 text-right">{t('lb.draws')}</th>
                          {/if}
                          <th class="w-8 py-2.5 text-right">{t('lb.losses')}</th>
                          <th class="hidden w-10 py-2.5 text-right min-[420px]:table-cell">
                            {t('lb.played')}
                          </th>
                          <th class="w-11 py-2.5 text-right">{t('lb.diff')}</th>
                        {/if}
                        <th class="w-11 py-2.5 pr-1 text-right">
                          <span class="sr-only">{t('recap.title')}</span>
                        </th>
                      </tr>
                    </thead>
                    <tbody class="divide-y divide-border">
                      {#each displayedSnapshot.leaderboard as row, idx (row.sessionPlayerId)}
                        {@const rowSetDiff = row.setDiff ?? 0}
                        {@const rowGameDiff = row.gameDiff ?? 0}
                        <tr
                          class="min-h-[52px] cursor-pointer hover:bg-muted/40"
                          onclick={() =>
                            (expandedId =
                              expandedId === row.sessionPlayerId ? null : row.sessionPlayerId)}
                        >
                          <td
                            class={cn(
                              'py-3.5 pl-3 font-bold tabular-nums',
                              idx === 0 ? 'text-primary' : 'text-muted-foreground',
                            )}
                          >
                            {idx + 1}
                          </td>
                          <td class="max-w-0 py-3.5 pr-2 font-semibold text-foreground">
                            <div class="truncate">{row.displayName}</div>
                            {#if expandedId === row.sessionPlayerId}
                              <div class="mt-0.5 text-xs font-normal text-muted-foreground tabular-nums">
                                {#if isSessionTourney}
                                  {t('lb.row_sets', {
                                    won: row.setsWon ?? 0,
                                    lost: row.setsLost ?? 0,
                                    gw: row.gamesWon ?? 0,
                                    gl: row.gamesLost ?? 0,
                                  })}
                                {:else}
                                  {t('lb.played')}: {row.gamesPlayed} · {row.pointsFor}–{row.pointsAgainst}
                                  {#if row.draws > 0}
                                    · {t('lb.row_draws', { n: row.draws })}
                                  {/if}
                                {/if}
                              </div>
                            {/if}
                          </td>
                          {#if isSessionTourney}
                            <td class="py-3.5 text-right font-semibold text-foreground tabular-nums">
                              {row.wins}
                            </td>
                            <td class="py-3.5 text-right text-muted-foreground tabular-nums">
                              {row.draws}
                            </td>
                            <td class="py-3.5 text-right text-muted-foreground tabular-nums">
                              {row.losses}
                            </td>
                            <td
                              class={cn(
                                'py-3.5 text-right font-semibold tabular-nums',
                                rowSetDiff > 0
                                  ? 'text-success'
                                  : rowSetDiff < 0
                                    ? 'text-destructive'
                                    : 'text-muted-foreground',
                              )}
                            >
                              {formatDiff(rowSetDiff)}
                            </td>
                            <td
                              class={cn(
                                'hidden py-3.5 text-right font-semibold tabular-nums min-[420px]:table-cell',
                                rowGameDiff > 0
                                  ? 'text-success'
                                  : rowGameDiff < 0
                                    ? 'text-destructive'
                                    : 'text-muted-foreground',
                              )}
                            >
                              {formatDiff(rowGameDiff)}
                            </td>
                          {:else if isSessionPointsMode}
                            <td class="py-3.5 text-right font-bold text-primary tabular-nums">
                              {row.americanoPoints}
                            </td>
                            <td
                              class={cn(
                                'py-3.5 text-right font-semibold tabular-nums',
                                row.pointDiff > 0
                                  ? 'text-success'
                                  : row.pointDiff < 0
                                    ? 'text-destructive'
                                    : 'text-muted-foreground',
                              )}
                            >
                              {formatDiff(row.pointDiff)}
                            </td>
                            <td class="py-3.5 text-right text-muted-foreground tabular-nums">
                              {row.wins}
                            </td>
                            {#if showSessionDraws}
                              <td class="py-3.5 text-right text-muted-foreground tabular-nums">
                                {row.draws}
                              </td>
                            {/if}
                          {:else}
                            <td class="py-3.5 text-right font-semibold text-foreground tabular-nums">
                              {row.wins}
                            </td>
                            {#if showSessionDraws}
                              <td class="py-3.5 text-right text-muted-foreground tabular-nums">
                                {row.draws}
                              </td>
                            {/if}
                            <td class="py-3.5 text-right text-muted-foreground tabular-nums">
                              {row.losses}
                            </td>
                            <td
                              class="hidden py-3.5 text-right text-muted-foreground tabular-nums min-[420px]:table-cell"
                            >
                              {row.gamesPlayed}
                            </td>
                            <td
                              class={cn(
                                'py-3.5 text-right font-semibold tabular-nums',
                                row.pointDiff > 0
                                  ? 'text-success'
                                  : row.pointDiff < 0
                                    ? 'text-destructive'
                                    : 'text-muted-foreground',
                              )}
                            >
                              {formatDiff(row.pointDiff)}
                            </td>
                          {/if}
                          <td class="py-1.5 pr-1 text-right">
                            {#if row.gamesPlayed > 0}
                              <button
                                type="button"
                                aria-label={`${t('recap.title')} ${row.displayName}`}
                                title={t('recap.title')}
                                class="inline-flex h-11 w-11 items-center justify-center rounded-sm text-muted-foreground hover:bg-muted hover:text-primary"
                                onclick={(e) => {
                                  e.stopPropagation();
                                  openShareRecap(row.sessionPlayerId);
                                }}
                              >
                                <Share2 size={16} strokeWidth={1.75} />
                              </button>
                            {/if}
                          </td>
                        </tr>
                      {/each}
                    </tbody>
                  </table>
                </Card>

                {#if isSessionTourney}
                  <p class="text-xs text-muted-foreground">{t('lb.alltime_padel_tourney_note')}</p>
                {:else if displayedSport === 'padel'}
                  <p class="text-xs text-muted-foreground">{t('lb.padel_note')}</p>
                {/if}
              {/if}
            {/if}
          </div>
        {/if}
      {/if}
    </div>
  {/if}
</main>

<ShareRecapSheet
  open={shareSheetOpen}
  snapshot={displayedSnapshot}
  initialPlayerId={sharePlayerId}
  onClose={() => (shareSheetOpen = false)}
/>
