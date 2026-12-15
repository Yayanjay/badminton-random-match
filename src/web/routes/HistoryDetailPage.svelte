<script lang="ts">
  import { ChevronDown, ChevronUp, Receipt, Trash2 } from 'lucide-svelte';
  import { api } from '$lib/api/client';
  import { i18n, t } from '$lib/i18n/index.svelte';
  import { app } from '$lib/stores/app.svelte';
  import { cn, formatDate } from '$lib/utils';
  import type { SessionPlayerDto, SessionSnapshotDto } from '$shared/types';
  import Button from '$lib/components/ui/Button.svelte';
  import Card from '$lib/components/ui/Card.svelte';
  import ConfirmDialog from '$lib/components/ui/ConfirmDialog.svelte';

  interface Props {
    sessionId: string;
  }

  let { sessionId }: Props = $props();

  let snapshot = $state<SessionSnapshotDto | null>(null);
  let loading = $state(true);
  let openRoundId = $state<string | null>(null);
  let deleteConfirmOpen = $state(false);
  let busy = $state(false);

  const playersMap = $derived.by(() => {
    const map = new Map<string, SessionPlayerDto>();
    if (!snapshot) return map;
    for (const p of snapshot.players) map.set(p.id, p);
    return map;
  });

  $effect(() => {
    void loadSession(sessionId);
  });

  async function loadSession(id: string) {
    loading = true;
    try {
      const res = await api.getSession(id);
      snapshot = res.data;
      openRoundId = snapshot?.rounds[0]?.id ?? null;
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
        {formatDate(snapshot.session.startedAt, i18n.locale)} ·
        {t(`format.${snapshot.session.format}`)} ·
        {t(`rule.${snapshot.session.genderRule}`)} ·
        {t('hist.players_count', { n: snapshot.players.length })}
      </p>
      <div class="mt-4 flex flex-wrap gap-2">
        <Button
          variant="outline"
          size="sm"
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
                <th class="w-10 py-2.5 pl-3 text-left">{t('lb.rank')}</th>
                <th class="py-2.5 text-left">{t('lb.player')}</th>
                {#if snapshot.session.scheduleMode === 'americano'}
                  <th class="w-14 py-2.5 text-right">{t('lb.points')}</th>
                  <th class="w-14 py-2.5 pr-3 text-right">{t('lb.diff')}</th>
                {:else}
                  <th class="w-11 py-2.5 text-right">{t('lb.wins')}</th>
                  <th class="w-11 py-2.5 text-right">{t('lb.losses')}</th>
                  <th class="w-14 py-2.5 pr-3 text-right">{t('lb.diff')}</th>
                {/if}
              </tr>
            </thead>
            <tbody class="divide-y divide-border">
              {#each snapshot.leaderboard as row, idx (row.sessionPlayerId)}
                <tr>
                  <td
                    class={cn(
                      'py-3 pl-3 font-bold tabular-nums',
                      idx === 0 ? 'text-primary' : 'text-muted-foreground',
                    )}
                  >
                    {idx + 1}
                  </td>
                  <td class="py-3 pr-2 font-semibold text-foreground">{row.displayName}</td>
                  {#if snapshot.session.scheduleMode === 'americano'}
                    <td class="py-3 text-right font-bold text-primary tabular-nums">
                      {row.americanoPoints}
                    </td>
                    <td class="py-3 pr-3 text-right font-semibold tabular-nums">
                      {formatDiff(row.pointDiff)}
                    </td>
                  {:else}
                    <td class="py-3 text-right font-semibold tabular-nums">{row.wins}</td>
                    <td class="py-3 text-right text-muted-foreground tabular-nums">{row.losses}</td>
                    <td
                      class={cn(
                        'py-3 pr-3 text-right font-semibold tabular-nums',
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
      </div>
    {/if}

    <!-- Rounds Accordion -->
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
                  <div class="flex items-center justify-between gap-2 rounded-md border border-border bg-card px-3 py-2.5 text-sm">
                    <span class="flex-1 truncate font-medium">
                      {m.teamA.map(nameOf).join(' & ')}
                    </span>
                    <span class="shrink-0 rounded bg-muted px-2 py-0.5 font-bold tabular-nums">
                      {m.teamAScore !== null && m.teamBScore !== null
                        ? `${m.teamAScore} : ${m.teamBScore}`
                        : t('live.vs')}
                    </span>
                    <span class="flex-1 truncate text-right font-medium">
                      {m.teamB.map(nameOf).join(' & ')}
                    </span>
                  </div>
                {/each}
              </div>
            {/if}
          </div>
        {/each}
      </Card>
    </div>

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
