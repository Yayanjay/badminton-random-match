<script lang="ts">
  import { api } from '$lib/api/client';
  import { t } from '$lib/i18n/index.svelte';
  import { app } from '$lib/stores/app.svelte';
  import { cn } from '$lib/utils';
  import type { AllTimeLeaderboardEntry, ClubDto, SessionFormat } from '$shared/types';
  import Card from '$lib/components/ui/Card.svelte';
  import SegmentedControl from '$lib/components/ui/SegmentedControl.svelte';

  let tab = $state<'session' | 'alltime'>('session');
  let expandedId = $state<string | null>(null);

  // All-time filters
  let clubs = $state<ClubDto[]>([]);
  let clubFilter = $state<string>('');
  let formatFilter = $state<'all' | SessionFormat>('all');
  let allTimeRows = $state<AllTimeLeaderboardEntry[]>([]);
  let loadingAllTime = $state(false);

  const snapshot = $derived(app.activeSnapshot);
  const isAmericano = $derived(snapshot?.session.scheduleMode === 'americano');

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
      {#if isAmericano}
        <p class="text-xs font-medium text-muted-foreground">{t('lb.americano_note')}</p>
      {/if}

      <Card class="overflow-hidden">
        <table class="w-full border-collapse text-sm">
          <thead>
            <tr class="border-b border-border bg-muted text-xs font-semibold text-muted-foreground">
              <th class="w-10 py-2.5 pl-3 text-left">{t('lb.rank')}</th>
              <th class="py-2.5 text-left">{t('lb.player')}</th>
              {#if isAmericano}
                <th class="w-14 py-2.5 text-right">{t('lb.points')}</th>
                <th class="w-14 py-2.5 text-right">{t('lb.diff')}</th>
                <th class="w-12 py-2.5 pr-3 text-right">{t('lb.wins')}</th>
              {:else}
                <th class="w-11 py-2.5 text-right">{t('lb.wins')}</th>
                <th class="w-11 py-2.5 text-right">{t('lb.losses')}</th>
                <th class="hidden w-12 py-2.5 text-right min-[380px]:table-cell">{t('lb.played')}</th>
                <th class="w-14 py-2.5 pr-3 text-right">{t('lb.diff')}</th>
              {/if}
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
                <td class="py-3.5 pr-2 font-semibold text-foreground">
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
                  <td class="py-3.5 pr-3 text-right text-muted-foreground tabular-nums">
                    {row.wins}
                  </td>
                {:else}
                  <td class="py-3.5 text-right font-semibold text-foreground tabular-nums">
                    {row.wins}
                  </td>
                  <td class="py-3.5 text-right text-muted-foreground tabular-nums">{row.losses}</td>
                  <td class="hidden py-3.5 text-right text-muted-foreground tabular-nums min-[380px]:table-cell">
                    {row.gamesPlayed}
                  </td>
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
  {:else}
    <!-- ALL-TIME LEADERBOARD -->
    <div class="space-y-3">
      <div class="flex flex-wrap items-center gap-2">
        <select
          aria-label={t('roster.club')}
          bind:value={clubFilter}
          onchange={() => void loadClubsAndAllTime()}
          class="h-11 min-w-[140px] flex-1 rounded-sm border border-input bg-card px-3 text-sm font-medium text-foreground"
        >
          <option value="">{t('hist.all_clubs')}</option>
          {#each clubs as c (c.id)}
            <option value={c.id}>{c.name}</option>
          {/each}
        </select>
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
