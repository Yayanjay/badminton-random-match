<script lang="ts">
  import { Share2 } from 'lucide-svelte';
  import { api } from '$lib/api/client';
  import { t } from '$lib/i18n/index.svelte';
  import { app } from '$lib/stores/app.svelte';
  import { cn, copyTextToClipboard, getClubLeaderboardUrl } from '$lib/utils';
  import type { AllTimeLeaderboardEntry, ClubDto, SessionFormat } from '$shared/types';
  import Button from '$lib/components/ui/Button.svelte';
  import Card from '$lib/components/ui/Card.svelte';
  import SegmentedControl from '$lib/components/ui/SegmentedControl.svelte';
  import Select from '$lib/components/ui/Select.svelte';
  import ShareRecapSheet from '$lib/components/ShareRecapSheet.svelte';

  let tab = $state<'session' | 'alltime'>('session');
  let expandedId = $state<string | null>(null);
  let shareSheetOpen = $state(false);
  let sharePlayerId = $state<string | null>(null);

  // All-time filters
  let clubs = $state<ClubDto[]>([]);
  let clubFilter = $state<string>('');
  let formatFilter = $state<'all' | SessionFormat>('all');
  let allTimeRows = $state<AllTimeLeaderboardEntry[]>([]);
  let loadingAllTime = $state(false);

  const snapshot = $derived(app.activeSnapshot);
  const isAmericano = $derived(snapshot?.session.scheduleMode === 'americano');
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
    if (tab === 'alltime') {
      void loadClubsAndAllTime();
    }
  });

  async function loadClubsAndAllTime() {
    loadingAllTime = true;
    try {
      const [clubsRes, statsRes] = await Promise.all([
        clubs.length > 0 ? Promise.resolve({ clubs }) : api.listClubs(),
        api.getAllTimeLeaderboard({
          clubId: clubFilter || undefined,
          format: formatFilter,
        }),
      ]);
      clubs = clubsRes.clubs;
      allTimeRows = statsRes.leaderboard;
    } catch (err) {
      app.handleError(err);
    } finally {
      loadingAllTime = false;
    }
  }

  function formatDiff(diff: number): string {
    if (diff > 0) return `+${diff}`;
    if (diff < 0) return `−${Math.abs(diff)}`;
    return '0';
  }

  function openShareRecap(playerId?: string) {
    sharePlayerId = playerId ?? snapshot?.leaderboard.find((r) => r.gamesPlayed > 0)?.sessionPlayerId ?? null;
    shareSheetOpen = true;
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
      <Card class="p-6 text-center">
        <p class="text-sm text-muted-foreground">{t('lb.empty')}</p>
      </Card>
    {:else}
      <div class="flex flex-wrap items-center justify-between gap-2">
        {#if isAmericano}
          <p class="text-xs font-medium text-muted-foreground">{t('lb.americano_note')}</p>
        {:else}
          <div></div>
        {/if}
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

      <Card class="overflow-hidden">
        <table class="w-full border-collapse text-sm">
          <thead>
            <tr class="border-b border-border bg-muted text-xs font-semibold text-muted-foreground">
              <th class="w-8 py-2.5 pl-3 text-left">{t('lb.rank')}</th>
              <th class="py-2.5 text-left">{t('lb.player')}</th>
              {#if isAmericano}
                <th class="w-12 py-2.5 text-right">{t('lb.points')}</th>
                <th class="w-12 py-2.5 text-right">{t('lb.diff')}</th>
                <th class="w-10 py-2.5 text-right">{t('lb.wins')}</th>
              {:else}
                <th class="w-9 py-2.5 text-right">{t('lb.wins')}</th>
                <th class="w-9 py-2.5 text-right">{t('lb.losses')}</th>
                <th class="hidden w-11 py-2.5 text-right min-[420px]:table-cell">{t('lb.played')}</th>
                <th class="w-12 py-2.5 text-right">{t('lb.diff')}</th>
              {/if}
              <th class="w-11 py-2.5 pr-1 text-right">
                <span class="sr-only">{t('recap.title')}</span>
              </th>
            </tr>
          </thead>
          <tbody class="divide-y divide-border">
            {#each snapshot.leaderboard as row, idx (row.sessionPlayerId)}
              <tr
                class="min-h-[52px] cursor-pointer hover:bg-muted/40"
                onclick={() =>
                  (expandedId = expandedId === row.sessionPlayerId ? null : row.sessionPlayerId)}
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
                    <div class="mt-0.5 text-xs font-normal text-muted-foreground">
                      {t('lb.played')}: {row.gamesPlayed} · {row.pointsFor}–{row.pointsAgainst}
                    </div>
                  {/if}
                </td>
                {#if isAmericano}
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
                {:else}
                  <td class="py-3.5 text-right font-semibold text-foreground tabular-nums">
                    {row.wins}
                  </td>
                  <td class="py-3.5 text-right text-muted-foreground tabular-nums">{row.losses}</td>
                  <td class="hidden py-3.5 text-right text-muted-foreground tabular-nums min-[420px]:table-cell">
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
    {/if}
  {:else}
    <!-- ALL-TIME LEADERBOARD -->
    <div class="space-y-3">
      <div class="flex flex-wrap items-center gap-2">
        <Select
          size="sm"
          ariaLabel={t('roster.club')}
          bind:value={clubFilter}
          options={clubFilterOptions}
          onchange={() => void loadClubsAndAllTime()}
          class="min-w-0 flex-1"
        />
        {#if clubFilter !== ''}
          <Button
            variant="outline"
            size="sm"
            class="h-11 shrink-0"
            aria-label={t('lb.copy_link')}
            title={t('lb.copy_link')}
            onclick={() => void copyClubLeaderboardLink()}
          >
            <Share2 size={16} strokeWidth={1.75} />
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
          <p class="text-sm text-muted-foreground">{t('lb.empty')}</p>
        </Card>
      {:else}
        <Card class="overflow-hidden">
          <table class="w-full border-collapse text-sm">
            <thead>
              <tr class="border-b border-border bg-muted text-xs font-semibold text-muted-foreground">
                <th class="w-10 py-2.5 pl-3 text-left">{t('lb.rank')}</th>
                <th class="py-2.5 text-left">{t('lb.player')}</th>
                <th class="hidden w-12 py-2.5 text-right min-[380px]:table-cell">{t('lb.sessions')}</th>
                <th class="w-11 py-2.5 text-right">{t('lb.wins')}</th>
                <th class="w-11 py-2.5 text-right">{t('lb.losses')}</th>
                <th class="w-14 py-2.5 pr-3 text-right">{t('lb.diff')}</th>
              </tr>
            </thead>
            <tbody class="divide-y divide-border">
              {#each allTimeRows as row, idx (row.playerId)}
                <tr class="min-h-[52px]">
                  <td
                    class={cn(
                      'py-3.5 pl-3 font-bold tabular-nums',
                      idx === 0 ? 'text-primary' : 'text-muted-foreground',
                    )}
                  >
                    {idx + 1}
                  </td>
                  <td class="py-3.5 pr-2 font-semibold text-foreground">
                    <div class="truncate">{row.name}</div>
                    <div class="text-xs font-normal text-muted-foreground">
                      {row.winPct}% · {row.games} {t('lb.played')}
                    </div>
                  </td>
                  <td class="hidden py-3.5 text-right text-muted-foreground tabular-nums min-[380px]:table-cell">
                    {row.sessions}
                  </td>
                  <td class="py-3.5 text-right font-semibold text-foreground tabular-nums">
                    {row.wins}
                  </td>
                  <td class="py-3.5 text-right text-muted-foreground tabular-nums">{row.losses}</td>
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
                </tr>
              {/each}
            </tbody>
          </table>
        </Card>
      {/if}

      <div class="space-y-1 text-xs text-muted-foreground">
        <p>{t('lb.alltime_note')}</p>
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
