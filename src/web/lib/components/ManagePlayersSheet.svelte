<script lang="ts">
  import { RefreshCw, UserPlus } from 'lucide-svelte';
  import { api } from '$lib/api/client';
  import { t } from '$lib/i18n/index.svelte';
  import { app } from '$lib/stores/app.svelte';
  import type {
    Gender,
    PlayerDto,
    SessionPlayerDto,
    SessionPlayerStatus,
    SessionSnapshotDto,
  } from '$shared/types';
  import Button from './ui/Button.svelte';
  import ConfirmDialog from './ui/ConfirmDialog.svelte';
  import Input from './ui/Input.svelte';
  import SegmentedControl from './ui/SegmentedControl.svelte';
  import Sheet from './ui/Sheet.svelte';

  interface Props {
    open: boolean;
    snapshot: SessionSnapshotDto;
    canRebuildCurrentRound: boolean;
    perCourtQueue?: boolean;
    onClose: () => void;
    onChanged: () => Promise<void>;
    onRebuildRound?: () => Promise<void>;
  }

  let {
    open,
    snapshot,
    canRebuildCurrentRound,
    perCourtQueue,
    onClose,
    onChanged,
    onRebuildRound,
  }: Props = $props();

  const isPerCourtQueue = $derived(perCourtQueue ?? snapshot.session.perCourtQueue);

  let view = $state<'list' | 'add'>('list');
  let filter = $state<'all' | SessionPlayerStatus>('all');
  let search = $state('');
  let busy = $state(false);
  let pendingLeavePlayer = $state<SessionPlayerDto | null>(null);

  // Add late player state
  let clubRoster = $state<PlayerDto[]>([]);
  let guestName = $state('');
  let guestGender = $state<string>('none');
  let guestSkill = $state(3);

  $effect(() => {
    if (open) {
      view = 'list';
      search = '';
      if (snapshot.session.clubId) {
        void loadClubRoster(snapshot.session.clubId);
      } else {
        clubRoster = [];
      }
    }
  });

  async function loadClubRoster(clubId: string) {
    try {
      const res = await api.listClubPlayers(clubId, false);
      clubRoster = res.players;
    } catch {
      clubRoster = [];
    }
  }

  const filteredPlayers = $derived(
    snapshot.players.filter((p) => {
      if (filter !== 'all' && p.status !== filter) return false;
      if (search.trim() && !p.displayName.toLowerCase().includes(search.trim().toLowerCase())) {
        return false;
      }
      return true;
    }),
  );

  const availableRosterPlayers = $derived.by(() => {
    const existingIds = new Set(
      snapshot.players.map((p) => p.playerId).filter((id): id is string => Boolean(id)),
    );
    return clubRoster.filter((p) => !existingIds.has(p.id));
  });

  async function setStatus(player: SessionPlayerDto, status: SessionPlayerStatus) {
    if (status === 'left' && player.status !== 'left') {
      pendingLeavePlayer = player;
      return;
    }
    await applyStatus(player.id, status);
  }

  async function applyStatus(spId: string, status: SessionPlayerStatus) {
    busy = true;
    try {
      await api.updateSessionPlayer(snapshot.session.id, spId, { status });
      await onChanged();
      app.toast(t('common.saved'), 'success');
    } catch (err) {
      app.handleError(err);
    } finally {
      busy = false;
      pendingLeavePlayer = null;
    }
  }

  async function addFromRoster(player: PlayerDto) {
    busy = true;
    try {
      await api.addSessionPlayer(snapshot.session.id, { playerId: player.id });
      await onChanged();
      app.toast(t('common.saved'), 'success');
    } catch (err) {
      app.handleError(err);
    } finally {
      busy = false;
    }
  }

  async function addGuest() {
    const trimmed = guestName.trim();
    if (!trimmed) return;
    busy = true;
    try {
      await api.addSessionPlayer(snapshot.session.id, {
        displayName: trimmed,
        gender: guestGender === 'none' ? null : (guestGender as Gender),
        skillLevel: guestSkill,
      });
      guestName = '';
      guestGender = 'none';
      guestSkill = 3;
      await onChanged();
      app.toast(t('common.saved'), 'success');
      view = 'list';
    } catch (err) {
      app.handleError(err);
    } finally {
      busy = false;
    }
  }
</script>

<Sheet
  {open}
  title={view === 'list' ? t('live.manage') : t('players.add_late')}
  {onClose}
>
  {#if view === 'list'}
    <div class="space-y-3">
      <div class="flex items-center justify-between gap-2 rounded-md bg-muted px-3 py-2 text-xs text-muted-foreground">
        <span>{isPerCourtQueue ? t('players.applies_next_match') : t('players.applies_next')}</span>
        {#if !isPerCourtQueue && canRebuildCurrentRound && onRebuildRound}
          <button
            type="button"
            disabled={busy}
            class="inline-flex items-center gap-1 font-semibold text-primary hover:underline"
            onclick={() => void onRebuildRound()}
          >
            <RefreshCw size={13} />
            <span>{t('players.rebuild')}</span>
          </button>
        {/if}
      </div>

      <Input bind:value={search} placeholder={t('common.search')} aria-label={t('common.search')} />

      <SegmentedControl
        value={filter}
        options={[
          { value: 'all', label: t('players.all') },
          { value: 'active', label: t('status.active') },
          { value: 'resting', label: t('status.resting') },
          { value: 'left', label: t('status.left') },
        ]}
        onchange={(v) => (filter = v as 'all' | SessionPlayerStatus)}
      />

      <div class="divide-y divide-border rounded-lg border border-border bg-card">
        {#each filteredPlayers as player (player.id)}
          <div class="flex flex-col gap-2 px-3.5 py-3 sm:flex-row sm:items-center sm:justify-between">
            <div class="min-w-0">
              <p
                class="truncate text-base font-semibold text-foreground"
                class:line-through={player.status === 'left'}
                class:text-muted-foreground={player.status === 'left'}
              >
                {player.displayName}
              </p>
              <p class="text-xs text-muted-foreground">
                {player.gender ?? '—'} · Skill {player.skillLevel}
              </p>
            </div>
            <SegmentedControl
              compact
              value={player.status}
              options={[
                { value: 'active', label: t('status.active') },
                { value: 'resting', label: t('players.rest') },
                { value: 'left', label: t('players.leave') },
              ]}
              onchange={(v) => void setStatus(player, v as SessionPlayerStatus)}
            />
          </div>
        {/each}
      </div>
    </div>
  {:else}
    <div class="space-y-5">
      <p class="text-sm text-muted-foreground">{t('players.late_info')}</p>

      {#if availableRosterPlayers.length > 0}
        <div class="space-y-2">
          <h3 class="text-sm font-semibold text-foreground">{t('players.from_roster')}</h3>
          <div class="divide-y divide-border rounded-lg border border-border bg-card">
            {#each availableRosterPlayers as rp (rp.id)}
              <div class="flex min-h-14 items-center justify-between gap-2 px-3.5 py-2">
                <div class="min-w-0">
                  <p class="truncate text-sm font-semibold text-foreground">{rp.name}</p>
                  <p class="text-xs text-muted-foreground">
                    {rp.gender ?? '—'} · Skill {rp.skillLevel}
                  </p>
                </div>
                <Button size="sm" variant="outline" disabled={busy} onclick={() => void addFromRoster(rp)}>
                  <UserPlus size={15} />
                  <span>{t('roster.add')}</span>
                </Button>
              </div>
            {/each}
          </div>
        </div>
      {/if}

      <form
        class="space-y-3 rounded-lg border border-border bg-background p-4"
        onsubmit={(e) => {
          e.preventDefault();
          void addGuest();
        }}
      >
        <h3 class="text-sm font-semibold text-foreground">{t('players.new_guest')}</h3>
        <Input
          bind:value={guestName}
          placeholder={t('roster.name')}
          maxlength={60}
          required
        />
        <div class="space-y-1.5">
          <span class="text-xs font-medium text-muted-foreground">{t('roster.gender')}</span>
          <SegmentedControl
            value={guestGender}
            options={[
              { value: 'M', label: t('gender.M') },
              { value: 'F', label: t('gender.F') },
              { value: 'none', label: t('gender.none') },
            ]}
            onchange={(v) => (guestGender = v)}
          />
        </div>
        <div class="space-y-1.5">
          <span class="text-xs font-medium text-muted-foreground">{t('roster.skill')}</span>
          <div class="grid grid-cols-5 gap-1.5">
            {#each [1, 2, 3, 4, 5] as lvl (lvl)}
              <button
                type="button"
                class="h-11 rounded-sm border text-sm font-semibold transition-colors"
                class:border-primary={guestSkill === lvl}
                class:bg-primary-soft={guestSkill === lvl}
                class:text-primary-ink={guestSkill === lvl}
                class:border-border={guestSkill !== lvl}
                class:bg-card={guestSkill !== lvl}
                onclick={() => (guestSkill = lvl)}
              >
                {lvl}
              </button>
            {/each}
          </div>
        </div>
        <Button type="submit" class="w-full" disabled={busy || !guestName.trim()}>
          <UserPlus size={16} />
          <span>{t('setup.guest')}</span>
        </Button>
      </form>
    </div>
  {/if}

  {#snippet footer()}
    {#if view === 'list'}
      <Button variant="outline" class="w-full" onclick={() => (view = 'add')}>
        <UserPlus size={16} />
        <span>{t('players.add_late')}</span>
      </Button>
    {:else}
      <Button variant="outline" class="w-full" onclick={() => (view = 'list')}>
        {t('common.back')}
      </Button>
    {/if}
  {/snippet}
</Sheet>

<ConfirmDialog
  open={pendingLeavePlayer !== null}
  title={t('players.mark_left')}
  description={pendingLeavePlayer
    ? t('players.leave_confirm', { name: pendingLeavePlayer.displayName })
    : ''}
  confirmLabel={t('players.mark_left')}
  destructive
  {busy}
  onConfirm={() => {
    if (pendingLeavePlayer) void applyStatus(pendingLeavePlayer.id, 'left');
  }}
  onCancel={() => (pendingLeavePlayer = null)}
/>
