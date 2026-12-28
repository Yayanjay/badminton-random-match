<script lang="ts">
  import { Share2 } from 'lucide-svelte';
  import { t } from '$lib/i18n/index.svelte';
  import { cn } from '$lib/utils';
  import type { SessionDto, SessionLeaderboardEntry, Sport } from '$shared/types';
  import Card from '$lib/components/ui/Card.svelte';

  interface Props {
    session: Pick<SessionDto, 'sport' | 'scoringMode' | 'scheduleMode'>;
    leaderboard: SessionLeaderboardEntry[];
    onSharePlayer?: (sessionPlayerId: string) => void;
    showNote?: boolean;
  }

  let { session, leaderboard, onSharePlayer, showNote = true }: Props = $props();

  let expandedId = $state<string | null>(null);

  const sport = $derived<Sport>(session.sport ?? 'badminton');
  const isTourney = $derived(session.scoringMode === 'padel_tournament');
  const isPointsMode = $derived(
    !isTourney && (session.scheduleMode === 'americano' || session.scheduleMode === 'mexicano'),
  );
  const showDraws = $derived(sport === 'padel' || leaderboard.some((r) => r.draws > 0));
  const hasShareAction = $derived(typeof onSharePlayer === 'function');

  $effect(() => {
    if (!expandedId) return;
    if (!leaderboard.some((r) => r.sessionPlayerId === expandedId)) {
      expandedId = null;
    }
  });

  function formatDiff(diff: number): string {
    if (diff > 0) return `+${diff}`;
    if (diff < 0) return `−${Math.abs(diff)}`;
    return '0';
  }

  function diffColorClass(diff: number): string {
    if (diff > 0) return 'text-success';
    if (diff < 0) return 'text-destructive';
    return 'text-muted-foreground';
  }
</script>

<div class="space-y-2.5">
  <Card class="overflow-hidden">
    <table class="w-full border-collapse text-sm">
      <thead>
        <tr class="border-b border-border bg-muted text-xs font-semibold text-muted-foreground">
          <th class="w-8 py-2.5 pl-3 text-left">{t('lb.rank')}</th>
          <th class="py-2.5 text-left">{t('lb.player')}</th>
          {#if isTourney}
            <th class="w-7 py-2.5 text-right">{t('lb.wins')}</th>
            <th class="w-7 py-2.5 text-right">{t('lb.draws')}</th>
            <th class="w-7 py-2.5 text-right">{t('lb.losses')}</th>
            <th class={cn('w-12 py-2.5 text-right', !hasShareAction && 'pr-3 min-[420px]:pr-0')}>
              {t('lb.sets_diff')}
            </th>
            <th
              class={cn(
                'hidden w-14 py-2.5 text-right min-[420px]:table-cell',
                !hasShareAction && 'pr-3',
              )}
            >
              {t('lb.games_diff')}
            </th>
          {:else if isPointsMode}
            <th class="w-10 py-2.5 text-right">{t('lb.points')}</th>
            <th class="w-11 py-2.5 text-right">{t('lb.diff')}</th>
            <th class={cn('w-7 py-2.5 text-right', !showDraws && !hasShareAction && 'pr-3')}>
              {t('lb.wins')}
            </th>
            {#if showDraws}
              <th class={cn('w-7 py-2.5 text-right', !hasShareAction && 'pr-3')}>
                {t('lb.draws')}
              </th>
            {/if}
          {:else}
            <th class="w-8 py-2.5 text-right">{t('lb.wins')}</th>
            {#if showDraws}
              <th class="w-8 py-2.5 text-right">{t('lb.draws')}</th>
            {/if}
            <th class="w-8 py-2.5 text-right">{t('lb.losses')}</th>
            <th class="hidden w-10 py-2.5 text-right min-[420px]:table-cell">
              {t('lb.played')}
            </th>
            <th class={cn('w-11 py-2.5 text-right', !hasShareAction && 'pr-3')}>
              {t('lb.diff')}
            </th>
          {/if}
          {#if hasShareAction}
            <th class="w-11 py-2.5 pr-1 text-right">
              <span class="sr-only">{t('recap.title')}</span>
            </th>
          {/if}
        </tr>
      </thead>
      <tbody class="divide-y divide-border">
        {#each leaderboard as row, idx (row.sessionPlayerId)}
          {@const rowSetDiff = row.setDiff ?? 0}
          {@const rowGameDiff = row.gameDiff ?? 0}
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
                <div class="mt-0.5 text-xs font-normal text-muted-foreground tabular-nums">
                  {#if isTourney}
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
            {#if isTourney}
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
                  !hasShareAction && 'pr-3 min-[420px]:pr-0',
                  diffColorClass(rowSetDiff),
                )}
              >
                {formatDiff(rowSetDiff)}
              </td>
              <td
                class={cn(
                  'hidden py-3.5 text-right font-semibold tabular-nums min-[420px]:table-cell',
                  !hasShareAction && 'pr-3',
                  diffColorClass(rowGameDiff),
                )}
              >
                {formatDiff(rowGameDiff)}
              </td>
            {:else if isPointsMode}
              <td class="py-3.5 text-right font-bold text-primary tabular-nums">
                {row.americanoPoints}
              </td>
              <td
                class={cn(
                  'py-3.5 text-right font-semibold tabular-nums',
                  diffColorClass(row.pointDiff),
                )}
              >
                {formatDiff(row.pointDiff)}
              </td>
              <td
                class={cn(
                  'py-3.5 text-right text-muted-foreground tabular-nums',
                  !showDraws && !hasShareAction && 'pr-3',
                )}
              >
                {row.wins}
              </td>
              {#if showDraws}
                <td
                  class={cn(
                    'py-3.5 text-right text-muted-foreground tabular-nums',
                    !hasShareAction && 'pr-3',
                  )}
                >
                  {row.draws}
                </td>
              {/if}
            {:else}
              <td class="py-3.5 text-right font-semibold text-foreground tabular-nums">
                {row.wins}
              </td>
              {#if showDraws}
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
                  !hasShareAction && 'pr-3',
                  diffColorClass(row.pointDiff),
                )}
              >
                {formatDiff(row.pointDiff)}
              </td>
            {/if}
            {#if hasShareAction}
              <td class="py-1.5 pr-1 text-right">
                {#if row.gamesPlayed > 0}
                  <button
                    type="button"
                    aria-label={t('recap.share_player', { name: row.displayName })}
                    title={t('recap.title')}
                    class="inline-flex h-11 w-11 items-center justify-center rounded-sm text-muted-foreground hover:bg-muted hover:text-primary"
                    onclick={(e) => {
                      e.stopPropagation();
                      onSharePlayer?.(row.sessionPlayerId);
                    }}
                  >
                    <Share2 size={16} strokeWidth={1.75} />
                  </button>
                {/if}
              </td>
            {/if}
          </tr>
        {/each}
      </tbody>
    </table>
  </Card>

  {#if showNote && (isTourney || sport === 'padel' || isPointsMode)}
    <div class="space-y-1 text-xs text-muted-foreground">
      {#if isPointsMode}
        <p>{t('lb.americano_note')}</p>
      {/if}
      {#if isTourney}
        <p>{t('lb.alltime_padel_tourney_note')}</p>
      {:else if sport === 'padel'}
        <p>{t('lb.padel_note')}</p>
      {/if}
    </div>
  {/if}
</div>
