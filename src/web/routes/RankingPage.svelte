<script lang="ts">
  import { untrack } from 'svelte';
  import { Link2, Share2 } from 'lucide-svelte';
  import { api } from '$lib/api/client';
  import { t } from '$lib/i18n/index.svelte';
  import { getTourneyFormatShortLabel } from '$lib/scoring-display';
  import { app } from '$lib/stores/app.svelte';
  import {
    cn,
    copyTextToClipboard,
    getClubLeaderboardUrl,
    getSessionLeaderboardUrl,
  } from '$lib/utils';
  import type { AllTimeLeaderboardEntry, ClubDto, SessionFormat, Sport } from '$shared/types';
  import Button from '$lib/components/ui/Button.svelte';
  import Card from '$lib/components/ui/Card.svelte';
  import SegmentedControl from '$lib/components/ui/SegmentedControl.svelte';
  import Select from '$lib/components/ui/Select.svelte';
  import SessionLeaderboardTable from '$lib/components/SessionLeaderboardTable.svelte';
  import ShareRecapSheet from '$lib/components/ShareRecapSheet.svelte';

  let tab = $state<'session' | 'alltime'>('session');
  let shareSheetOpen = $state(false);
  let sharePlayerId = $state<string | null>(null);

  // All-time filters (persisted across 5s active-session polling)
  let clubs = $state<ClubDto[]>([]);
  let clubFilter = $state<string>('');
  let formatFilter = $state<'all' | SessionFormat>('all');
  let sportFilter = $state<Sport>('badminton');
  let sportInitialized = $state(false);
  let sportManuallySet = $state(false);
  let allTimeRows = $state<AllTimeLeaderboardEntry[]>([]);
  let loadingAllTime = $state(false);
  let allTimeLoadSeq = 0;

  const snapshot = $derived(app.activeSnapshot);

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
      parts.push(t(`format.${s.format}`));
    } else if (s.scheduleMode === 'americano') {
      parts.push(t('mode.americano'));
      parts.push(t(`format.${s.format}`));
    } else {
      parts.push(t(`format.${s.format}`));
    }
    return parts.join(' · ');
  });

  const showAllTimeDraws = $derived(
    sportFilter === 'padel' || allTimeRows.some((r) => r.draws > 0),
  );
  const hasAllTimeTourney = $derived(
    sportFilter === 'padel' &&
      allTimeRows.some((r) => (r.setsWon ?? 0) > 0 || (r.setsLost ?? 0) > 0),
  );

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

  $effect(() => {
    if (tab !== 'alltime') return;
    untrack(() => {
      if (!sportInitialized) {
        sportInitialized = true;
        if (!sportManuallySet) {
          const selectedClub = clubs.find((c) => c.id === clubFilter);
          sportFilter =
            selectedClub?.defaultSport ?? app.activeSnapshot?.session.sport ?? 'badminton';
        }
      }
      void loadClubsAndAllTime();
    });
  });

  async function loadClubsAndAllTime() {
    const seq = ++allTimeLoadSeq;
    loadingAllTime = true;
    try {
      const clubsRes = clubs.length > 0 ? { clubs } : await api.listClubs();
      if (seq !== allTimeLoadSeq) return;
      clubs = clubsRes.clubs;
      if (!sportManuallySet && clubFilter) {
        const selectedClub = clubsRes.clubs.find((c) => c.id === clubFilter);
        if (selectedClub && selectedClub.defaultSport !== sportFilter) {
          sportFilter = selectedClub.defaultSport;
        }
      }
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

  function handleClubChange(nextClubId: string) {
    clubFilter = nextClubId;
    if (!sportManuallySet) {
      const selectedClub = clubs.find((c) => c.id === nextClubId);
      sportFilter = selectedClub?.defaultSport ?? app.activeSnapshot?.session.sport ?? 'badminton';
    }
    void loadClubsAndAllTime();
  }

  function handleSportChange(nextSport: Sport) {
    sportFilter = nextSport;
    sportManuallySet = true;
    sportInitialized = true;
    void loadClubsAndAllTime();
  }

  function formatDiff(diff: number): string {
    if (diff > 0) return `+${diff}`;
    if (diff < 0) return `−${Math.abs(diff)}`;
    return '0';
  }

  function openShareRecap(playerId?: string) {
    sharePlayerId =
      playerId ?? snapshot?.leaderboard.find((r) => r.gamesPlayed > 0)?.sessionPlayerId ?? null;
    shareSheetOpen = true;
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

  async function copyClubLeaderboardLink() {
    if (!clubFilter) return;
    const ok = await copyTextToClipboard(getClubLeaderboardUrl(clubFilter));
    if (ok) {
      app.toast(t('lb.link_copied'), 'success');
    } else {
      app.toast(t('err.generic'), 'error');
    }
  }
</script>

<div class="space-y-4">
  <SegmentedControl
    value={tab}
    options={[
      { value: 'session', label: t('lb.this_session') },
      { value: 'alltime', label: t('lb.all_time') },
    ]}
    onchange={(v) => (tab = v as 'session' | 'alltime')}
  />

  {#if tab === 'session'}
    {#if !snapshot}
      <Card class="p-6 text-center">
        <p class="text-sm text-muted-foreground">{t('live.no_session')}</p>
      </Card>
    {:else if snapshot.leaderboard.length === 0 || snapshot.leaderboard.every((r) => r.gamesPlayed === 0)}
      <div class="flex flex-wrap items-center justify-between gap-2">
        <p class="min-w-0 flex-1 truncate text-xs font-medium text-muted-foreground">
          {sessionMetaLine}
        </p>
        <Button
          variant="outline"
          size="sm"
          class="h-11 shrink-0"
          onclick={() => void copySessionLeaderboardLink()}
        >
          <Link2 size={16} strokeWidth={1.75} />
          <span>{t('lb.copy_session_link')}</span>
        </Button>
      </div>
      <Card class="space-y-1 p-6 text-center">
        <p class="text-sm text-muted-foreground">{t('lb.empty')}</p>
      </Card>
    {:else}
      <div class="flex flex-wrap items-center justify-between gap-2">
        <p class="min-w-0 flex-1 truncate text-xs font-medium text-muted-foreground">
          {sessionMetaLine}
        </p>
        <div class="flex shrink-0 items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            class="h-11 shrink-0"
            onclick={() => void copySessionLeaderboardLink()}
          >
            <Link2 size={16} strokeWidth={1.75} />
            <span>{t('lb.copy_session_link')}</span>
          </Button>
          <Button
            variant="outline"
            size="sm"
            class="h-11 shrink-0"
            onclick={() => openShareRecap()}
          >
            <Share2 size={16} strokeWidth={1.75} />
            <span>{t('recap.title')}</span>
          </Button>
        </div>
      </div>

      <SessionLeaderboardTable
        session={snapshot.session}
        leaderboard={snapshot.leaderboard}
        onSharePlayer={(playerId) => openShareRecap(playerId)}
      />
    {/if}
  {:else}
    <!-- ALL-TIME LEADERBOARD -->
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
        {#if clubFilter !== ''}
          <Button
            variant="outline"
            size="sm"
            class="h-11 shrink-0"
            title={t('lb.copy_link')}
            onclick={() => void copyClubLeaderboardLink()}
          >
            <Link2 size={16} strokeWidth={1.75} />
            <span>{t('lb.share_link')}</span>
          </Button>
        {/if}
        {#if clubFilter || formatFilter !== 'all'}
          <button
            type="button"
            class="min-h-[44px] px-2 text-sm font-medium text-primary hover:underline"
            onclick={() => {
              clubFilter = '';
              formatFilter = 'all';
              void loadClubsAndAllTime();
            }}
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
        onchange={(v) => {
          formatFilter = v as 'all' | SessionFormat;
          void loadClubsAndAllTime();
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
  {/if}
</div>

<ShareRecapSheet
  open={shareSheetOpen}
  snapshot={snapshot}
  initialPlayerId={sharePlayerId}
  onClose={() => (shareSheetOpen = false)}
/>
