<script lang="ts">
  import { ChevronRight } from 'lucide-svelte';
  import { api } from '$lib/api/client';
  import { i18n, t } from '$lib/i18n/index.svelte';
  import { app } from '$lib/stores/app.svelte';
  import { formatDate } from '$lib/utils';
  import type { ClubDto, SessionListItemDto } from '$shared/types';
  import Badge from '$lib/components/ui/Badge.svelte';
  import Button from '$lib/components/ui/Button.svelte';
  import Card from '$lib/components/ui/Card.svelte';
  import Select from '$lib/components/ui/Select.svelte';

  const PAGE_SIZE = 20;

  let clubs = $state<ClubDto[]>([]);
  let clubFilter = $state<string>('');
  let sessions = $state<SessionListItemDto[]>([]);
  let total = $state(0);
  let loading = $state(true);
  let loadingMore = $state(false);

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
    void loadInitial();
  });

  async function loadInitial() {
    loading = true;
    try {
      const [clubsRes, sessRes] = await Promise.all([
        clubs.length > 0 ? Promise.resolve({ clubs }) : api.listClubs(),
        api.listSessions({
          clubId: clubFilter || undefined,
          limit: PAGE_SIZE,
          offset: 0,
        }),
      ]);
      clubs = clubsRes.clubs;
      sessions = sessRes.sessions;
      total = sessRes.total;
    } catch (err) {
      app.handleError(err);
    } finally {
      loading = false;
    }
  }

  async function loadMore() {
    if (loadingMore) return;
    loadingMore = true;
    try {
      const res = await api.listSessions({
        clubId: clubFilter || undefined,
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

  function modeLabel(s: SessionListItemDto): string {
    if (s.perCourtQueue) return t('mode.court_queue');
    if (s.scheduleMode === 'americano') return t('mode.americano');
    if (s.scheduleMode === 'full_schedule') return t('mode.full');
    return t('mode.round');
  }
</script>

<div class="space-y-4">
  <div class="flex items-center gap-2">
    <Select
      size="sm"
      ariaLabel={t('roster.club')}
      bind:value={clubFilter}
      options={clubFilterOptions}
      onchange={() => void loadInitial()}
      class="min-w-0 flex-1"
    />
    {#if clubFilter}
      <button
        type="button"
        class="min-h-[44px] px-2 text-sm font-medium text-primary hover:underline"
        onclick={() => {
          clubFilter = '';
          void loadInitial();
        }}
      >
        {t('common.reset')}
      </button>
    {/if}
  </div>

  {#if loading}
    <div class="space-y-2">
      <div class="h-20 animate-pulse rounded-lg bg-muted"></div>
      <div class="h-20 animate-pulse rounded-lg bg-muted"></div>
    </div>
  {:else if sessions.length === 0}
    <Card class="p-6 text-center">
      <p class="text-sm text-muted-foreground">{t('hist.empty')}</p>
    </Card>
  {:else}
    <Card class="divide-y divide-border overflow-hidden">
      {#each sessions as s (s.id)}
        <button
          type="button"
          class="flex min-h-[76px] w-full items-center justify-between gap-3 px-4 py-3 text-left transition-colors hover:bg-muted/40"
          onclick={() => app.navigate(`/history/${encodeURIComponent(s.id)}`)}
        >
          <div class="min-w-0 flex-1">
            <p class="truncate text-base font-semibold text-foreground">{s.title}</p>
            <p class="mt-0.5 text-xs text-muted-foreground">
              {formatDate(s.startedAt, i18n.locale)} · {t(`format.${s.format}`)} ·
              {t(`rule.${s.genderRule}`)} · {t('hist.players_count', { n: s.playerCount })}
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
      <Button variant="outline" class="w-full" disabled={loadingMore} onclick={() => void loadMore()}>
        {loadingMore ? t('common.loading') : t('common.load_more')}
      </Button>
    {/if}
  {/if}
</div>
