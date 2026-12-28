<script lang="ts">
  import { untrack } from 'svelte';
  import { ChevronRight } from 'lucide-svelte';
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
    Sport,
  } from '$shared/types';
  import Badge from '$lib/components/ui/Badge.svelte';
  import Button from '$lib/components/ui/Button.svelte';
  import Card from '$lib/components/ui/Card.svelte';
  import SegmentedControl from '$lib/components/ui/SegmentedControl.svelte';
  import Select from '$lib/components/ui/Select.svelte';

  const PAGE_SIZE = 20;

  let tab = $state<'sessions' | 'alltime'>('sessions');
  let clubs = $state<ClubDto[]>([]);
  let clubFilter = $state<string>('');
  let formatFilter = $state<'all' | SessionFormat>('all');
  let sportFilter = $state<Sport>('badminton');
  let sportInitialized = $state(false);
  let sportManuallySet = $state(false);

  // Sessions tab state
  let sessions = $state<SessionListItemDto[]>([]);
  let total = $state(0);
  let loadingSessions = $state(true);
  let loadingMore = $state(false);
  let sessionsLoadSeq = 0;

  // All-time tab state
  let allTimeRows = $state<AllTimeLeaderboardEntry[]>([]);
  let loadingAllTime = $state(false);
  let allTimeLoadSeq = 0;

  const clubFilterOptions = $derived([
    { value: '', label: t('hist.all_clubs') },
    ...clubs.map((c) => ({
      value: c.id,
      label: c.name,
      meta:
        typeof c.activePlayerCount === 'number'
          ? t('hist.players_count', { n: c.activePlayerCount })
          : undefined,
    })),
  ]);

  const filteredSessions = $derived(
    formatFilter === 'all' ? sessions : sessions.filter((s) => s.format === formatFilter),
  );

  const showAllTimeDraws = $derived(
    sportFilter === 'padel' || allTimeRows.some((r) => r.draws > 0),
  );
  const hasAllTimeTourney = $derived(
    sportFilter === 'padel' &&
      allTimeRows.some((r) => (r.setsWon ?? 0) > 0 || (r.setsLost ?? 0) > 0),
  );

  $effect(() => {
    const activeTab = tab;
    untrack(() => {
      if (!sportInitialized) {
        sportInitialized = true;
        if (!sportManuallySet) {
          const selectedClub = clubs.find((c) => c.id === clubFilter);
          sportFilter =
            selectedClub?.defaultSport ?? app.activeSnapshot?.session.sport ?? 'badminton';
        }
      }
      if (activeTab === 'sessions') {
        void loadSessionsInitial();
      } else {
        void loadAllTime();
      }
    });
  });

  async function ensureClubsLoaded(): Promise<ClubDto[]> {
    if (clubs.length > 0) return clubs;
    const clubsRes = await api.listClubs();
    clubs = clubsRes.clubs;
    return clubsRes.clubs;
  }

  async function loadSessionsInitial() {
    const seq = ++sessionsLoadSeq;
    loadingSessions = true;
    try {
      await ensureClubsLoaded();
      if (seq !== sessionsLoadSeq) return;
      const sessRes = await api.listSessions({
        clubId: clubFilter || undefined,
        sport: sportFilter,
        limit: PAGE_SIZE,
        offset: 0,
      });
      if (seq !== sessionsLoadSeq) return;
      sessions = sessRes.sessions;
      total = sessRes.total;
    } catch (err) {
      if (seq === sessionsLoadSeq) app.handleError(err);
    } finally {
      if (seq === sessionsLoadSeq) loadingSessions = false;
    }
  }

  async function loadMore() {
    if (loadingMore) return;
    loadingMore = true;
    try {
      const res = await api.listSessions({
        clubId: clubFilter || undefined,
        sport: sportFilter,
        limit: PAGE_SIZE,
        offset: sessions.length,
      });
      sessions = [...sessions, ...res.sessions];
      total = res.total;
    } catch (err) {
      app.handleError(err);
    } finally {
      loadingMore = false;
    }
  }

  async function loadAllTime() {
    const seq = ++allTimeLoadSeq;
    loadingAllTime = true;
    try {
      await ensureClubsLoaded();
      if (seq !== allTimeLoadSeq) return;
      const statsRes = await api.getAllTimeLeaderboard({
        clubId: clubFilter || undefined,
        format: formatFilter,
        sport: sportFilter,
      });
      if (seq !== allTimeLoadSeq) return;
      allTimeRows = statsRes.leaderboard;
    } catch (err) {
      if (seq === allTimeLoadSeq) app.handleError(err);
    } finally {
      if (seq === allTimeLoadSeq) loadingAllTime = false;
    }
  }

  function reloadCurrentTab() {
    if (tab === 'sessions') {
      void loadSessionsInitial();
    } else {
      void loadAllTime();
    }
  }

  function handleClubChange(nextClubId: string) {
    clubFilter = nextClubId;
    if (!sportManuallySet) {
      const selectedClub = clubs.find((c) => c.id === nextClubId);
      sportFilter = selectedClub?.defaultSport ?? app.activeSnapshot?.session.sport ?? 'badminton';
    }
    reloadCurrentTab();
  }

  function handleSportChange(nextSport: Sport) {
    sportFilter = nextSport;
    sportManuallySet = true;
    sportInitialized = true;
    reloadCurrentTab();
  }

  function handleFormatChange(nextFormat: 'all' | SessionFormat) {
    formatFilter = nextFormat;
    if (tab === 'alltime') {
      void loadAllTime();
    }
  }

  function resetFilters() {
    clubFilter = '';
    formatFilter = 'all';
    reloadCurrentTab();
  }

  function modeLabel(s: SessionListItemDto): string {
    if (s.perCourtQueue) return t('mode.court_queue');
    if (s.scheduleMode === 'mexicano') return t('mode.mexicano');
    if (s.scheduleMode === 'americano') return t('mode.americano');
    if (s.scheduleMode === 'full_schedule') return t('mode.full');
    return t('mode.round');
  }

  function sessionMetaLine(s: SessionListItemDto): string {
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
      parts.push(t(`format.${s.format}`));
    } else if (s.scheduleMode === 'americano') {
      parts.push(t('mode.americano'));
      parts.push(t(`format.${s.format}`));
    } else {
      parts.push(t(`format.${s.format}`));
      parts.push(t(`rule.${s.genderRule}`));
    }
    parts.push(t('hist.players_count', { n: s.playerCount }));
    parts.push(formatDate(s.startedAt, i18n.locale));
    return parts.join(' · ');
  }

  function formatDiff(diff: number): string {
    if (diff > 0) return `+${diff}`;
    if (diff < 0) return `−${Math.abs(diff)}`;
    return '0';
  }
</script>

<div class="space-y-4">
  <SegmentedControl
    value={tab}
    options={[
      { value: 'sessions', label: t('hist.sessions') },
      { value: 'alltime', label: t('hist.ranking') },
    ]}
    onchange={(v) => (tab = v as 'sessions' | 'alltime')}
  />

  {#if tab === 'sessions'}
    <!-- 2-row sticky filter at 360px -->
    <div class="sticky top-14 z-20 space-y-2 bg-background/95 py-2 backdrop-blur">
      <div class="flex items-center gap-2">
        <Select
          size="sm"
          ariaLabel={t('roster.club')}
          value={clubFilter}
          options={clubFilterOptions}
          onchange={handleClubChange}
          class="min-w-0 flex-1"
        />
        <div
          role="tablist"
          aria-label={t('lb.filter_sport')}
          class="inline-flex shrink-0 items-center gap-1 rounded-md bg-muted p-1"
        >
          {#each ['badminton', 'padel'] as sp (sp)}
            {@const active = sportFilter === sp}
            <button
              type="button"
              role="tab"
              aria-selected={active}
              class={cn(
                'min-h-[44px] whitespace-nowrap rounded-sm px-2.5 text-[13px] font-semibold transition-colors',
                active
                  ? 'bg-card text-foreground shadow-sm'
                  : 'text-muted-foreground hover:text-foreground',
              )}
              onclick={() => handleSportChange(sp as Sport)}
            >
              {t(`sport.${sp}`)}
            </button>
          {/each}
        </div>
      </div>

      <div class="flex flex-wrap items-center gap-2">
        <SegmentedControl
          class="min-w-0 flex-1"
          value={formatFilter}
          options={[
            { value: 'all', label: t('hist.all') },
            { value: 'doubles', label: t('format.doubles') },
            { value: 'singles', label: t('format.singles') },
          ]}
          onchange={(v) => handleFormatChange(v as 'all' | SessionFormat)}
        />
        {#if clubFilter || formatFilter !== 'all'}
          <button
            type="button"
            class="min-h-[44px] shrink-0 px-2 text-sm font-medium text-primary hover:underline"
            onclick={resetFilters}
          >
            {t('common.reset')}
          </button>
        {/if}
      </div>
    </div>

    {#if loadingSessions}
      <div class="space-y-2">
        <div class="h-20 animate-pulse rounded-lg bg-muted"></div>
        <div class="h-20 animate-pulse rounded-lg bg-muted"></div>
      </div>
    {:else if filteredSessions.length === 0}
      <Card class="p-6 text-center">
        <p class="text-sm text-muted-foreground">{t('hist.empty')}</p>
      </Card>
    {:else}
      <Card class="divide-y divide-border overflow-hidden">
        {#each filteredSessions as s (s.id)}
          <button
            type="button"
            class="flex min-h-[76px] w-full items-center justify-between gap-3 px-4 py-3 text-left transition-colors hover:bg-muted/40"
            onclick={() => app.navigate(`/history/${encodeURIComponent(s.id)}`)}
          >
            <div class="min-w-0 flex-1">
              <p class="truncate text-base font-semibold text-foreground">{s.title}</p>
              <p class="mt-0.5 truncate text-xs text-muted-foreground">
                {sessionMetaLine(s)}
              </p>
              <div class="mt-2 flex flex-wrap items-center gap-1.5">
                <Badge variant={s.status === 'active' ? 'default' : 'secondary'}>
                  {modeLabel(s)}
                </Badge>
                {#if s.hasExpense}
                  <Badge
                    variant={s.payingCount > 0 && s.paidCount >= s.payingCount
                      ? 'success'
                      : 'warning'}
                  >
                    {t('hist.paid_badge', { paid: s.paidCount, total: s.payingCount })}
                  </Badge>
                {/if}
              </div>
            </div>
            <ChevronRight size={18} class="shrink-0 text-muted-foreground" />
          </button>
        {/each}
      </Card>

      {#if sessions.length < total}
        <Button
          variant="outline"
          class="w-full"
          disabled={loadingMore}
          onclick={() => void loadMore()}
        >
          {loadingMore ? t('common.loading') : t('common.load_more')}
        </Button>
      {/if}
    {/if}
  {:else}
    <!-- ALL-TIME RANKING TAB -->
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

      <div class="flex flex-wrap items-center gap-2">
        <Select
          size="sm"
          ariaLabel={t('roster.club')}
          value={clubFilter}
          options={clubFilterOptions}
          onchange={handleClubChange}
          class="min-w-0 flex-1"
        />
        {#if clubFilter || formatFilter !== 'all'}
          <button
            type="button"
            class="min-h-[44px] shrink-0 px-2 text-sm font-medium text-primary hover:underline"
            onclick={resetFilters}
          >
            {t('common.reset')}
          </button>
        {/if}
      </div>

      <SegmentedControl
        value={formatFilter}
        options={[
          { value: 'all', label: t('hist.all') },
          { value: 'doubles', label: t('format.doubles') },
          { value: 'singles', label: t('format.singles') },
        ]}
        onchange={(v) => handleFormatChange(v as 'all' | SessionFormat)}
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
  {/if}
</div>
