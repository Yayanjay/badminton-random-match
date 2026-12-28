<script lang="ts">
  import { ChevronDown, ChevronUp, Handshake, Receipt, Share2, Trash2 } from 'lucide-svelte';
  import { api } from '$lib/api/client';
  import { i18n, t } from '$lib/i18n/index.svelte';
  import { formatTournamentSetsLine, getTourneyFormatShortLabel } from '$lib/scoring-display';
  import { app } from '$lib/stores/app.svelte';
  import { cn, formatDate } from '$lib/utils';
  import type {
    MatchDto,
    PadelTournamentConfig,
    SessionPlayerDto,
    SessionSnapshotDto,
  } from '$shared/types';
  import Badge from '$lib/components/ui/Badge.svelte';
  import Button from '$lib/components/ui/Button.svelte';
  import Card from '$lib/components/ui/Card.svelte';
  import ConfirmDialog from '$lib/components/ui/ConfirmDialog.svelte';
  import ShareRecapSheet from '$lib/components/ShareRecapSheet.svelte';

  interface Props {
    sessionId: string;
  }

  let { sessionId }: Props = $props();

  let snapshot = $state<SessionSnapshotDto | null>(null);
  let loading = $state(true);
  let openRoundId = $state<string | null>(null);
  let expandedPlayerId = $state<string | null>(null);
  let courtFilter = $state<number | 'all'>('all');
  let deleteConfirmOpen = $state(false);
  let busy = $state(false);
  let shareSheetOpen = $state(false);
  let sharePlayerId = $state<string | null>(null);

  const isTourney = $derived(snapshot?.session.scoringMode === 'padel_tournament');
  const isPointsMode = $derived(
    !isTourney &&
      (snapshot?.session.scheduleMode === 'americano' ||
        snapshot?.session.scheduleMode === 'mexicano'),
  );
  const showDraws = $derived(
    snapshot?.session.sport === 'padel' || Boolean(snapshot?.leaderboard.some((r) => r.draws > 0)),
  );
  const hasShareableRecap = $derived(
    Boolean(snapshot?.leaderboard.some((r) => r.gamesPlayed > 0)),
  );

  const summaryMetaLine = $derived.by(() => {
    if (!snapshot) return '';
    const s = snapshot.session;
    const parts: string[] = [t(`sport.${s.sport ?? 'badminton'}`)];
    if (s.scoringMode === 'padel_tournament') {
      const cfg = s.scoringConfig as PadelTournamentConfig;
      parts.push(t('setup.scoring_tournament'));
      const fmtShort = getTourneyFormatShortLabel(s);
      if (fmtShort) parts.push(fmtShort);
      parts.push(
        cfg.deuceRule === 'advantage' ? t('setup.deuce_advantage') : t('setup.deuce_golden'),
      );
    } else if (s.scoringMode === 'padel_social') {
      parts.push(t('setup.scoring_social'));
      if (s.perCourtQueue) parts.push(t('mode.court_queue'));
      else if (s.scheduleMode === 'mexicano') parts.push(t('mode.mexicano'));
      else if (s.scheduleMode === 'americano') parts.push(t('mode.americano'));
      else if (s.scheduleMode === 'full_schedule') parts.push(t('mode.full'));
      else parts.push(t('mode.round'));
    } else {
      if (s.perCourtQueue) parts.push(t('mode.court_queue'));
      else if (s.scheduleMode === 'mexicano') parts.push(t('mode.mexicano'));
      else if (s.scheduleMode === 'americano') parts.push(t('mode.americano'));
    }
    parts.push(t(`format.${s.format}`));
    parts.push(t(`rule.${s.genderRule}`));
    parts.push(t('hist.players_count', { n: snapshot.players.length }));
    parts.push(formatDate(s.startedAt, i18n.locale));
    return parts.join(' · ');
  });

  const playersMap = $derived.by(() => {
    const map = new Map<string, SessionPlayerDto>();
    if (!snapshot) return map;
    for (const p of snapshot.players) map.set(p.id, p);
    return map;
  });

  const courtQueueMatches = $derived.by(() => {
    if (!snapshot || !snapshot.session.perCourtQueue) return [];
    const counts = new Map<number, number>();
    const items: {
      roundId: string;
      roundNumber: number;
      courtNumber: number;
      courtMatchNumber: number;
      match: SessionSnapshotDto['rounds'][number]['matches'][number];
    }[] = [];
    for (const r of snapshot.rounds) {
      for (const m of r.matches) {
        const nextNum = (counts.get(m.courtNumber) ?? 0) + 1;
        counts.set(m.courtNumber, nextNum);
        items.push({
          roundId: r.id,
          roundNumber: r.roundNumber,
          courtNumber: m.courtNumber,
          courtMatchNumber: nextNum,
          match: m,
        });
      }
    }
    return items;
  });

  const availableCourtNumbers = $derived.by(() => {
    const set = new Set<number>();
    for (const item of courtQueueMatches) set.add(item.courtNumber);
    return [...set].sort((a, b) => a - b);
  });

  const filteredCourtQueueMatches = $derived(
    courtFilter === 'all'
      ? courtQueueMatches
      : courtQueueMatches.filter((item) => item.courtNumber === courtFilter),
  );

  $effect(() => {
    void loadSession(sessionId);
  });

  async function loadSession(id: string) {
    loading = true;
    try {
      const res = await api.getSession(id);
      snapshot = res.data;
      openRoundId = snapshot?.rounds[0]?.id ?? null;
      expandedPlayerId = null;
      courtFilter = 'all';
    } catch (err) {
      app.handleError(err);
      snapshot = null;
    } finally {
      loading = false;
    }
  }

  function nameOf(id: string): string {
    return playersMap.get(id)?.displayName ?? '—';
  }

  function formatDiff(diff: number): string {
    if (diff > 0) return `+${diff}`;
    if (diff < 0) return `−${Math.abs(diff)}`;
    return '0';
  }

  function isMatchScored(m: MatchDto): boolean {
    return m.teamAScore !== null && m.teamBScore !== null;
  }

  function isMatchDraw(m: MatchDto): boolean {
    return !isTourney && isMatchScored(m) && m.teamAScore === m.teamBScore;
  }

  function matchWinner(m: MatchDto): 'A' | 'B' | null {
    if (!isMatchScored(m)) return null;
    if (isTourney && m.scoreDetail?.winner) return m.scoreDetail.winner;
    if ((m.teamAScore ?? 0) > (m.teamBScore ?? 0)) return 'A';
    if ((m.teamBScore ?? 0) > (m.teamAScore ?? 0)) return 'B';
    return null;
  }

  function matchScoreLabel(m: MatchDto): string {
    if (isTourney && m.scoreDetail && m.scoreDetail.sets.length > 0) {
      return formatTournamentSetsLine(m.scoreDetail);
    }
    if (!isMatchScored(m)) return t('live.vs');
    if (isMatchDraw(m)) return `${m.teamAScore}–${m.teamBScore}`;
    return `${m.teamAScore} : ${m.teamBScore}`;
  }

  function openShareRecap(playerId?: string) {
    sharePlayerId =
      playerId ?? snapshot?.leaderboard.find((r) => r.gamesPlayed > 0)?.sessionPlayerId ?? null;
    shareSheetOpen = true;
  }

  async function deleteSession() {
    if (!snapshot || busy) return;
    busy = true;
    try {
      await api.deleteSession(snapshot.session.id);
      if (app.activeSnapshot?.session.id === snapshot.session.id) {
        app.setActiveSnapshot(null);
      }
      deleteConfirmOpen = false;
      app.toast(t('hist.deleted'), 'success');
      app.navigate('/history', true);
    } catch (err) {
      app.handleError(err);
    } finally {
      busy = false;
    }
  }
</script>

<div class="space-y-5">
  {#if loading}
    <div class="h-32 animate-pulse rounded-lg bg-muted"></div>
    <div class="h-48 animate-pulse rounded-lg bg-muted"></div>
  {:else if !snapshot}
    <Card class="p-6 text-center">
      <p class="text-sm text-muted-foreground">{t('err.generic')}</p>
    </Card>
  {:else}
    <!-- Summary -->
    <Card class="p-4">
      <h2 class="text-xl font-bold text-foreground">{snapshot.session.title}</h2>
      <p class="mt-1 text-sm text-muted-foreground">
        {summaryMetaLine}
      </p>
      <div class="mt-4 flex flex-wrap gap-2">
        {#if hasShareableRecap}
          <Button
            variant="default"
            size="sm"
            class="h-11"
            onclick={() => openShareRecap()}
          >
            <Share2 size={16} strokeWidth={1.75} />
            <span>{t('recap.title')}</span>
          </Button>
        {/if}
        <Button
          variant="outline"
          size="sm"
          class="h-11"
          onclick={() => app.navigate(`/cost/${encodeURIComponent(snapshot!.session.id)}`)}
        >
          <Receipt size={16} />
          <span>{t('cost.title')}</span>
        </Button>
      </div>
    </Card>

    <!-- Leaderboard -->
    {#if snapshot.leaderboard.length > 0}
      <div class="space-y-2">
        <h3 class="text-base font-semibold text-foreground">{t('nav.ranking')}</h3>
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
                  <th class="w-12 py-2.5 text-right">{t('lb.sets_diff')}</th>
                  <th class="hidden w-14 py-2.5 text-right min-[420px]:table-cell">
                    {t('lb.games_diff')}
                  </th>
                {:else if isPointsMode}
                  <th class="w-10 py-2.5 text-right">{t('lb.points')}</th>
                  <th class="w-11 py-2.5 text-right">{t('lb.diff')}</th>
                  <th class="w-7 py-2.5 text-right">{t('lb.wins')}</th>
                  {#if showDraws}
                    <th class="w-7 py-2.5 text-right">{t('lb.draws')}</th>
                  {/if}
                {:else}
                  <th class="w-8 py-2.5 text-right">{t('lb.wins')}</th>
                  {#if showDraws}
                    <th class="w-8 py-2.5 text-right">{t('lb.draws')}</th>
                  {/if}
                  <th class="w-8 py-2.5 text-right">{t('lb.losses')}</th>
                  <th class="w-11 py-2.5 text-right">{t('lb.diff')}</th>
                {/if}
                <th class="w-11 py-2.5 pr-1 text-right">
                  <span class="sr-only">{t('recap.title')}</span>
                </th>
              </tr>
            </thead>
            <tbody class="divide-y divide-border">
              {#each snapshot.leaderboard as row, idx (row.sessionPlayerId)}
                {@const rowSetDiff = row.setDiff ?? 0}
                {@const rowGameDiff = row.gameDiff ?? 0}
                <tr
                  class="min-h-[52px] cursor-pointer hover:bg-muted/40"
                  onclick={() =>
                    (expandedPlayerId =
                      expandedPlayerId === row.sessionPlayerId ? null : row.sessionPlayerId)}
                >
                  <td
                    class={cn(
                      'py-3 pl-3 font-bold tabular-nums',
                      idx === 0 ? 'text-primary' : 'text-muted-foreground',
                    )}
                  >
                    {idx + 1}
                  </td>
                  <td class="max-w-0 py-3 pr-2 font-semibold text-foreground">
                    <div class="truncate">{row.displayName}</div>
                    {#if expandedPlayerId === row.sessionPlayerId}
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
                    <td class="py-3 text-right font-semibold tabular-nums">{row.wins}</td>
                    <td class="py-3 text-right text-muted-foreground tabular-nums">{row.draws}</td>
                    <td class="py-3 text-right text-muted-foreground tabular-nums">{row.losses}</td>
                    <td
                      class={cn(
                        'py-3 text-right font-semibold tabular-nums',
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
                        'hidden py-3 text-right font-semibold tabular-nums min-[420px]:table-cell',
                        rowGameDiff > 0
                          ? 'text-success'
                          : rowGameDiff < 0
                            ? 'text-destructive'
                            : 'text-muted-foreground',
                      )}
                    >
                      {formatDiff(rowGameDiff)}
                    </td>
                  {:else if isPointsMode}
                    <td class="py-3 text-right font-bold text-primary tabular-nums">
                      {row.americanoPoints}
                    </td>
                    <td
                      class={cn(
                        'py-3 text-right font-semibold tabular-nums',
                        row.pointDiff > 0
                          ? 'text-success'
                          : row.pointDiff < 0
                            ? 'text-destructive'
                            : 'text-muted-foreground',
                      )}
                    >
                      {formatDiff(row.pointDiff)}
                    </td>
                    <td class="py-3 text-right text-muted-foreground tabular-nums">{row.wins}</td>
                    {#if showDraws}
                      <td class="py-3 text-right text-muted-foreground tabular-nums">{row.draws}</td>
                    {/if}
                  {:else}
                    <td class="py-3 text-right font-semibold tabular-nums">{row.wins}</td>
                    {#if showDraws}
                      <td class="py-3 text-right text-muted-foreground tabular-nums">{row.draws}</td>
                    {/if}
                    <td class="py-3 text-right text-muted-foreground tabular-nums">{row.losses}</td>
                    <td
                      class={cn(
                        'py-3 text-right font-semibold tabular-nums',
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
                  <td class="py-1 pr-1 text-right">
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
      </div>
    {/if}

    <!-- Matches (Per-Court Queue) or Rounds Accordion -->
    {#if snapshot.session.perCourtQueue}
      <div class="space-y-2.5">
        <h3 class="text-base font-semibold text-foreground">
          {t('hist.matches')} ({filteredCourtQueueMatches.length})
        </h3>

        {#if availableCourtNumbers.length > 1}
          <div class="flex items-center gap-1.5 overflow-x-auto pb-0.5">
            <button
              type="button"
              class={cn(
                'min-h-[44px] shrink-0 rounded-full border px-3.5 text-xs font-semibold transition-colors',
                courtFilter === 'all'
                  ? 'border-primary bg-primary text-primary-foreground'
                  : 'border-border bg-card text-muted-foreground hover:text-foreground',
              )}
              onclick={() => (courtFilter = 'all')}
            >
              {t('hist.all_courts')}
            </button>
            {#each availableCourtNumbers as cnNum (cnNum)}
              <button
                type="button"
                class={cn(
                  'min-h-[44px] shrink-0 rounded-full border px-3.5 text-xs font-semibold transition-colors',
                  courtFilter === cnNum
                    ? 'border-primary bg-primary text-primary-foreground'
                    : 'border-border bg-card text-muted-foreground hover:text-foreground',
                )}
                onclick={() => (courtFilter = cnNum)}
              >
                {t('live.court', { n: cnNum })}
              </button>
            {/each}
          </div>
        {/if}

        <Card class="divide-y divide-border overflow-hidden">
          {#each filteredCourtQueueMatches as item (item.match.id)}
            {@const winner = matchWinner(item.match)}
            {@const draw = isMatchDraw(item.match)}
            <div class="space-y-1.5 px-4 py-3">
              <div class="flex items-center justify-between gap-2 text-xs font-semibold text-muted-foreground tabular-nums">
                <span>
                  {t('live.court', { n: item.courtNumber })} · {t('live.match_num', {
                    n: item.courtMatchNumber,
                  })}
                </span>
                {#if draw}
                  <Badge variant="secondary" class="h-6 px-2 text-[11px]">
                    <Handshake size={12} strokeWidth={1.75} />
                    <span>{t('live.draw')}</span>
                  </Badge>
                {/if}
              </div>
              <div class="flex items-center justify-between gap-2 text-sm">
                <span
                  class={cn(
                    'flex-1 truncate font-medium',
                    winner === 'A' ? 'font-semibold text-primary' : 'text-foreground',
                  )}
                >
                  {item.match.teamA.map(nameOf).join(' & ')}
                </span>
                <span class="shrink-0 rounded bg-muted px-2 py-0.5 font-bold tabular-nums">
                  {matchScoreLabel(item.match)}
                </span>
                <span
                  class={cn(
                    'flex-1 truncate text-right font-medium',
                    winner === 'B' ? 'font-semibold text-primary' : 'text-foreground',
                  )}
                >
                  {item.match.teamB.map(nameOf).join(' & ')}
                </span>
              </div>
            </div>
          {/each}
        </Card>
      </div>
    {:else}
      <div class="space-y-2">
        <h3 class="text-base font-semibold text-foreground">
          {t('hist.rounds')} ({snapshot.rounds.length})
        </h3>
        <Card class="divide-y divide-border overflow-hidden">
          {#each snapshot.rounds as round (round.id)}
            {@const expanded = openRoundId === round.id}
            <div>
              <button
                type="button"
                class="flex min-h-14 w-full items-center justify-between px-4 py-3 text-left font-semibold text-foreground hover:bg-muted/40"
                onclick={() => (openRoundId = expanded ? null : round.id)}
              >
                <span>{t('live.round', { n: round.roundNumber })}</span>
                {#if expanded}
                  <ChevronUp size={18} class="text-muted-foreground" />
                {:else}
                  <ChevronDown size={18} class="text-muted-foreground" />
                {/if}
              </button>
              {#if expanded}
                <div class="space-y-2 border-t border-border bg-background px-4 py-3">
                  {#each round.matches as m (m.id)}
                    {@const winner = matchWinner(m)}
                    {@const draw = isMatchDraw(m)}
                    <div class="space-y-1.5 rounded-md border border-border bg-card px-3 py-2.5 text-sm">
                      {#if draw}
                        <div class="flex justify-end">
                          <Badge variant="secondary" class="h-6 px-2 text-[11px]">
                            <Handshake size={12} strokeWidth={1.75} />
                            <span>{t('live.draw')}</span>
                          </Badge>
                        </div>
                      {/if}
                      <div class="flex items-center justify-between gap-2">
                        <span
                          class={cn(
                            'flex-1 truncate font-medium',
                            winner === 'A' ? 'font-semibold text-primary' : 'text-foreground',
                          )}
                        >
                          {m.teamA.map(nameOf).join(' & ')}
                        </span>
                        <span class="shrink-0 rounded bg-muted px-2 py-0.5 font-bold tabular-nums">
                          {matchScoreLabel(m)}
                        </span>
                        <span
                          class={cn(
                            'flex-1 truncate text-right font-medium',
                            winner === 'B' ? 'font-semibold text-primary' : 'text-foreground',
                          )}
                        >
                          {m.teamB.map(nameOf).join(' & ')}
                        </span>
                      </div>
                    </div>
                  {/each}
                </div>
              {/if}
            </div>
          {/each}
        </Card>
      </div>
    {/if}

    {#if app.isHost}
      <Button
        variant="destructive"
        class="w-full"
        disabled={busy}
        onclick={() => (deleteConfirmOpen = true)}
      >
        <Trash2 size={16} />
        <span>{t('hist.delete')}</span>
      </Button>
    {/if}
  {/if}
</div>

<ConfirmDialog
  open={deleteConfirmOpen}
  title={t('hist.delete')}
  description={t('hist.delete_confirm')}
  confirmLabel={t('hist.delete')}
  destructive
  {busy}
  onConfirm={() => void deleteSession()}
  onCancel={() => (deleteConfirmOpen = false)}
/>

<ShareRecapSheet
  open={shareSheetOpen}
  {snapshot}
  initialPlayerId={sharePlayerId}
  onClose={() => (shareSheetOpen = false)}
/>
