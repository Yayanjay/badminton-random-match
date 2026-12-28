<script lang="ts">
  import { untrack } from 'svelte';
  import { ChevronRight } from 'lucide-svelte';
  import { api } from '$lib/api/client';
  import { i18n, t } from '$lib/i18n/index.svelte';
  import { getTourneyFormatShortLabel } from '$lib/scoring-display';
  import { app } from '$lib/stores/app.svelte';
  import { cn, formatDate } from '$lib/utils';
  import type { ClubDto, SessionFormat, SessionListItemDto, Sport } from '$shared/types';
  import Badge from '$lib/components/ui/Badge.svelte';
  import Button from '$lib/components/ui/Button.svelte';
  import Card from '$lib/components/ui/Card.svelte';
  import SegmentedControl from '$lib/components/ui/SegmentedControl.svelte';
  import Select from '$lib/components/ui/Select.svelte';

  const PAGE_SIZE = 20;

  let clubs = $state<ClubDto[]>([]);
  let clubFilter = $state<string>('');
  let formatFilter = $state<'all' | SessionFormat>('all');
  let sportFilter = $state<Sport>('badminton');
  let sportInitialized = $state(false);
  let sportManuallySet = $state(false);

  let sessions = $state<SessionListItemDto[]>([]);
  let total = $state(0);
  let loadingSessions = $state(true);
  let loadingMore = $state(false);
  let sessionsLoadSeq = 0;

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

  $effect(() => {
    untrack(() => {
      if (!sportInitialized) {
        sportInitialized = true;
        if (!sportManuallySet) {
          const selectedClub = clubs.find((c) => c.id === clubFilter);
          sportFilter =
            selectedClub?.defaultSport ?? app.activeSnapshot?.session.sport ?? 'badminton';
        }
      }
      void loadSessionsInitial();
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

  function handleClubChange(nextClubId: string) {
    clubFilter = nextClubId;
    if (!sportManuallySet) {
      const selectedClub = clubs.find((c) => c.id === nextClubId);
      sportFilter = selectedClub?.defaultSport ?? app.activeSnapshot?.session.sport ?? 'badminton';
    }
    void loadSessionsInitial();
  }

  function handleSportChange(nextSport: Sport) {
    sportFilter = nextSport;
    sportManuallySet = true;
    sportInitialized = true;
    void loadSessionsInitial();
  }

  function handleFormatChange(nextFormat: 'all' | SessionFormat) {
    formatFilter = nextFormat;
  }

  function resetFilters() {
    clubFilter = '';
    formatFilter = 'all';
    void loadSessionsInitial();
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
</script>

<div class="space-y-4">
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
</div>
