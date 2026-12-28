<script lang="ts">
  import {
    AlertTriangle,
    Archive,
    Check,
    Lock,
    Minus,
    Pencil,
    Plus,
    Share2,
    Trash2,
    UserPlus,
  } from 'lucide-svelte';
  import { api } from '$lib/api/client';
  import { i18n, t } from '$lib/i18n/index.svelte';
  import { app } from '$lib/stores/app.svelte';
  import { cn, copyTextToClipboard, formatDate, getClubLeaderboardUrl } from '$lib/utils';
  import { SPORT_CONFIGS } from '$shared/sports';
  import type {
    ClubDto,
    Gender,
    GenderRule,
    PadelDeuceRule,
    PadelMatchFormat,
    PlayerDto,
    ScheduleMode,
    ScoringConfig,
    ScoringMode,
    SessionFormat,
    SessionPlayerSeedInput,
    Sport,
  } from '$shared/types';
  import ActionMenu from '$lib/components/ui/ActionMenu.svelte';
  import Alert from '$lib/components/ui/Alert.svelte';
  import Badge from '$lib/components/ui/Badge.svelte';
  import Button from '$lib/components/ui/Button.svelte';
  import Card from '$lib/components/ui/Card.svelte';
  import ConfirmDialog from '$lib/components/ui/ConfirmDialog.svelte';
  import Input from '$lib/components/ui/Input.svelte';
  import SegmentedControl from '$lib/components/ui/SegmentedControl.svelte';
  import Select from '$lib/components/ui/Select.svelte';
  import Sheet from '$lib/components/ui/Sheet.svelte';
  import Switch from '$lib/components/ui/Switch.svelte';

  interface Props {
    initialSubtab?: 'roster' | 'setup';
  }

  let { initialSubtab = 'roster' }: Props = $props();

  let subtab = $state<'roster' | 'setup'>('roster');

  $effect(() => {
    subtab = initialSubtab;
  });

  // Clubs & Roster state
  let clubs = $state<ClubDto[]>([]);
  let selectedClubId = $state<string>('');
  let players = $state<PlayerDto[]>([]);
  let showArchived = $state(false);
  let rosterSearch = $state('');
  let loadingRoster = $state(true);
  let busy = $state(false);

  // Create / Edit Club sheet
  let clubSheetOpen = $state(false);
  let editingClub = $state<ClubDto | null>(null);
  let clubFormName = $state('');
  let clubFormDefaultSport = $state<Sport>('badminton');
  let clubFormCurrency = $state('IDR');

  // Add / Edit Player sheet
  let playerSheetOpen = $state(false);
  let playerSheetMode = $state<'single' | 'bulk'>('single');
  let editingPlayer = $state<PlayerDto | null>(null);
  let formName = $state('');
  let formGender = $state<string>('none');
  let formSkill = $state(3);
  let bulkNames = $state('');
  let deletingPlayer = $state<PlayerDto | null>(null);

  // 3-Step Session Setup state
  let setupStep = $state<1 | 2 | 3>(1);
  let selectedPlayerIds = $state<Set<string>>(new Set());
  let guestPlayers = $state<
    { tempId: string; displayName: string; gender: Gender | null; skillLevel: number }[]
  >([]);
  let guestSheetOpen = $state(false);
  let guestName = $state('');
  let guestGender = $state<string>('none');
  let guestSkill = $state(3);

  let sport = $state<Sport>('badminton');
  let userPickedSport = $state(false);
  let scoringMode = $state<ScoringMode>('badminton_rally');
  let matchFormat = $state<PadelMatchFormat>('one_set');
  let deuceRule = $state<PadelDeuceRule>('golden_point');
  let superTiebreakSet3 = $state(true);

  let format = $state<SessionFormat>('doubles');
  let genderRule = $state<GenderRule>('any');
  let courtCount = $state(2);
  let skillBalancing = $state(true);
  let avoidRepeats = $state(true);
  let fairBenchRotation = $state(true);
  let scheduleMode = $state<ScheduleMode>('round_by_round');
  let perCourtQueue = $state(false);
  let totalRounds = $state(6);
  let targetPreset = $state<string>('21');
  let customTargetScore = $state(21);
  let sessionTitle = $state('');

  const selectedClub = $derived(clubs.find((c) => c.id === selectedClubId) ?? null);
  const clubOptions = $derived(
    clubs.map((c) => ({
      value: c.id,
      label: c.name,
      meta:
        typeof c.activePlayerCount === 'number'
          ? t('hist.players_count', { n: c.activePlayerCount })
          : undefined,
    })),
  );
  const currencyOptions = [
    { value: 'IDR', label: 'IDR' },
    { value: 'USD', label: 'USD' },
    { value: 'SGD', label: 'SGD' },
    { value: 'MYR', label: 'MYR' },
    { value: 'EUR', label: 'EUR' },
  ];
  const clubFormTrimmedName = $derived(clubFormName.trim());
  const clubFormUnchanged = $derived(
    editingClub !== null &&
      clubFormTrimmedName === editingClub.name &&
      clubFormDefaultSport === (editingClub.defaultSport ?? 'badminton') &&
      clubFormCurrency === editingClub.defaultCurrency,
  );
  const clubFormSaveDisabled = $derived(busy || !clubFormTrimmedName || clubFormUnchanged);

  const filteredRoster = $derived(
    players.filter((p) => {
      if (!rosterSearch.trim()) return true;
      return p.name.toLowerCase().includes(rosterSearch.trim().toLowerCase());
    }),
  );

  const activeRosterPlayers = $derived(players.filter((p) => !p.isArchived));

  const totalSelectedCount = $derived(selectedPlayerIds.size + guestPlayers.length);
  const perCourtPlayers = $derived(format === 'doubles' ? 4 : 2);
  const maxPossibleCourts = $derived(Math.min(6, Math.floor(totalSelectedCount / perCourtPlayers)));
  const usableCourts = $derived(Math.min(courtCount, maxPossibleCourts));
  const minPlayersNeeded = $derived(format === 'doubles' ? 4 : 2);
  const canUseCourtQueue = $derived(courtCount >= 2 && usableCourts >= 2);

  $effect(() => {
    if (perCourtQueue && !canUseCourtQueue) {
      perCourtQueue = false;
    }
  });

  const isPointsScheduleLocked = $derived(
    scheduleMode === 'americano' || scheduleMode === 'mexicano',
  );

  const sportTargetPresets = $derived(
    SPORT_CONFIGS[sport].targetScorePresets.map((n) => String(n)),
  );

  const resolvedTargetScore = $derived.by(() => {
    if (targetPreset === 'custom') {
      return Math.max(1, Math.min(99, Number(customTargetScore) || SPORT_CONFIGS[sport].defaultTargetScore));
    }
    const parsed = Number(targetPreset);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : SPORT_CONFIGS[sport].defaultTargetScore;
  });

  function applySportDefaults(nextSport: Sport, notify: boolean) {
    const cfg = SPORT_CONFIGS[nextSport];
    sport = nextSport;
    scoringMode = cfg.defaultScoringMode;
    scheduleMode = cfg.defaultScheduleMode;
    perCourtQueue = false;
    targetPreset = String(cfg.defaultTargetScore);
    customTargetScore = cfg.defaultTargetScore;
    if (nextSport === 'padel') {
      matchFormat = 'one_set';
      deuceRule = 'golden_point';
      superTiebreakSet3 = true;
    }
    if (notify) {
      app.toast(t('setup.rules_updated', { sport: t(`sport.${nextSport}`) }));
    }
  }

  function handleFormatChange(nextFormat: SessionFormat) {
    format = nextFormat;
    if (nextFormat === 'singles' && scheduleMode === 'mexicano') {
      scheduleMode = 'americano';
      app.toast(t('mode.mexicano_reverted'));
    }
  }

  function handleScoringStyleChange(nextMode: ScoringMode) {
    scoringMode = nextMode;
    if (nextMode === 'padel_social') {
      const validPresets = new Set([...SPORT_CONFIGS.padel.targetScorePresets.map(String), 'custom']);
      if (!validPresets.has(targetPreset)) {
        targetPreset = String(SPORT_CONFIGS.padel.defaultTargetScore);
        customTargetScore = SPORT_CONFIGS.padel.defaultTargetScore;
      }
    }
  }

  $effect(() => {
    void loadClubs();
  });

  $effect(() => {
    if (!userPickedSport) {
      const clubDefault = selectedClub?.defaultSport ?? 'badminton';
      if (sport !== clubDefault) {
        applySportDefaults(clubDefault, false);
      }
    }
  });

  $effect(() => {
    if (selectedClubId) {
      void loadPlayers(selectedClubId, showArchived);
    } else {
      players = [];
      loadingRoster = false;
    }
  });

  async function loadClubs() {
    loadingRoster = true;
    try {
      const res = await api.listClubs();
      clubs = res.clubs;
      if (clubs.length > 0 && !clubs.some((c) => c.id === selectedClubId)) {
        selectedClubId = clubs[0].id;
      } else if (clubs.length === 0) {
        selectedClubId = '';
        players = [];
        loadingRoster = false;
      }
    } catch (err) {
      app.handleError(err);
      loadingRoster = false;
    }
  }

  async function loadPlayers(clubId: string, includeArchived: boolean) {
    loadingRoster = true;
    try {
      const res = await api.listClubPlayers(clubId, includeArchived);
      players = res.players;
    } catch (err) {
      app.handleError(err);
    } finally {
      loadingRoster = false;
    }
  }

  function openCreateClub() {
    editingClub = null;
    clubFormName = '';
    clubFormDefaultSport = 'badminton';
    clubFormCurrency = 'IDR';
    clubSheetOpen = true;
  }

  function openEditClub() {
    if (!selectedClub) return;
    editingClub = selectedClub;
    clubFormName = selectedClub.name;
    clubFormDefaultSport = selectedClub.defaultSport ?? 'badminton';
    clubFormCurrency = selectedClub.defaultCurrency || 'IDR';
    clubSheetOpen = true;
  }

  async function copySelectedClubLeaderboardLink() {
    if (!selectedClub) return;
    const ok = await copyTextToClipboard(getClubLeaderboardUrl(selectedClub.id));
    if (ok) {
      app.toast(t('lb.link_copied'), 'success');
    } else {
      app.toast(t('err.generic'), 'error');
    }
  }

  function closeClubSheet() {
    if (busy) return;
    clubSheetOpen = false;
    editingClub = null;
  }

  async function saveClubForm() {
    const trimmed = clubFormName.trim();
    if (!trimmed || busy || clubFormUnchanged) return;
    busy = true;
    try {
      if (editingClub) {
        const res = await api.updateClub(editingClub.id, {
          name: trimmed,
          defaultCurrency: clubFormCurrency,
          defaultSport: clubFormDefaultSport,
        });
        clubs = clubs.map((c) => (c.id === res.club.id ? res.club : c));
        clubSheetOpen = false;
        editingClub = null;
        app.toast(t('common.saved'), 'success');
      } else {
        const res = await api.createClub({
          name: trimmed,
          defaultCurrency: clubFormCurrency,
          defaultSport: clubFormDefaultSport,
        });
        clubs = [...clubs, res.club];
        selectedClubId = res.club.id;
        clubFormName = '';
        clubSheetOpen = false;
        app.toast(t('common.saved'), 'success');
      }
    } catch (err) {
      app.handleError(err);
    } finally {
      busy = false;
    }
  }

  function openAddPlayer() {
    editingPlayer = null;
    playerSheetMode = 'single';
    formName = '';
    formGender = 'none';
    formSkill = 3;
    bulkNames = '';
    playerSheetOpen = true;
  }

  function openEditPlayer(p: PlayerDto) {
    editingPlayer = p;
    playerSheetMode = 'single';
    formName = p.name;
    formGender = p.gender ?? 'none';
    formSkill = p.skillLevel;
    playerSheetOpen = true;
  }

  async function savePlayerForm() {
    if (!selectedClubId || busy) return;
    busy = true;
    try {
      if (editingPlayer) {
        await api.updatePlayer(editingPlayer.id, {
          name: formName.trim(),
          gender: formGender === 'none' ? null : (formGender as Gender),
          skillLevel: formSkill,
        });
      } else if (playerSheetMode === 'bulk') {
        const names = bulkNames
          .split('\n')
          .map((s) => s.trim())
          .filter((s) => s.length > 0);
        if (names.length === 0) {
          busy = false;
          return;
        }
        await api.createPlayers(
          selectedClubId,
          names.map((name) => ({ name, gender: null, skillLevel: 3 })),
        );
      } else {
        await api.createPlayers(selectedClubId, {
          name: formName.trim(),
          gender: formGender === 'none' ? null : (formGender as Gender),
          skillLevel: formSkill,
        });
      }
      playerSheetOpen = false;
      await loadPlayers(selectedClubId, showArchived);
      app.toast(t('common.saved'), 'success');
    } catch (err) {
      app.handleError(err);
    } finally {
      busy = false;
    }
  }

  async function toggleArchivePlayer(p: PlayerDto) {
    if (busy) return;
    busy = true;
    try {
      await api.updatePlayer(p.id, { isArchived: !p.isArchived });
      await loadPlayers(selectedClubId, showArchived);
      app.toast(t('common.saved'), 'success');
    } catch (err) {
      app.handleError(err);
    } finally {
      busy = false;
    }
  }

  async function confirmDeletePlayer() {
    if (!deletingPlayer || busy) return;
    busy = true;
    try {
      await api.deletePlayer(deletingPlayer.id);
      deletingPlayer = null;
      await loadPlayers(selectedClubId, showArchived);
      app.toast(t('common.saved'), 'success');
    } catch (err) {
      app.handleError(err);
    } finally {
      busy = false;
    }
  }

  // Setup helpers
  function toggleSelectPlayer(id: string) {
    const next = new Set(selectedPlayerIds);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    selectedPlayerIds = next;
  }

  function selectAllActive() {
    selectedPlayerIds = new Set(activeRosterPlayers.map((p) => p.id));
  }

  function clearSelection() {
    selectedPlayerIds = new Set();
    guestPlayers = [];
  }

  function addGuestToSetup() {
    const trimmed = guestName.trim();
    if (!trimmed) return;
    guestPlayers = [
      ...guestPlayers,
      {
        tempId: `guest-${Date.now()}-${Math.random()}`,
        displayName: trimmed,
        gender: guestGender === 'none' ? null : (guestGender as Gender),
        skillLevel: guestSkill,
      },
    ];
    guestName = '';
    guestGender = 'none';
    guestSkill = 3;
    guestSheetOpen = false;
  }

  function goToStep3() {
    if (!sessionTitle.trim()) {
      const clubPrefix = selectedClub ? selectedClub.name : 'Mabar';
      sessionTitle = `${clubPrefix} · ${formatDate(new Date().toISOString(), i18n.locale)}`;
    }
    setupStep = 3;
  }

  async function createAndStartSession() {
    if (busy || totalSelectedCount < minPlayersNeeded) return;
    busy = true;
    try {
      const seeds: SessionPlayerSeedInput[] = [];
      for (const id of selectedPlayerIds) {
        seeds.push({ playerId: id });
      }
      for (const g of guestPlayers) {
        seeds.push({
          playerId: null,
          displayName: g.displayName,
          gender: g.gender,
          skillLevel: g.skillLevel,
        });
      }

      const effectiveScheduleMode: ScheduleMode =
        format === 'singles' && scheduleMode === 'mexicano' ? 'americano' : scheduleMode;
      const effectiveScoringConfig: ScoringConfig =
        scoringMode === 'padel_tournament'
          ? { matchFormat, deuceRule, superTiebreakSet3 }
          : scoringMode === 'padel_social'
            ? { allowDraws: true, autoComplement: true }
            : {};
      const effectiveTargetScore =
        scoringMode === 'padel_tournament'
          ? matchFormat === 'short_set'
            ? 4
            : 6
          : resolvedTargetScore;

      const snapshot = await api.createSession({
        clubId: selectedClubId || null,
        title: sessionTitle.trim() || `Mabar ${formatDate(new Date().toISOString(), i18n.locale)}`,
        sport,
        format,
        genderRule,
        scheduleMode: effectiveScheduleMode,
        scoringMode,
        scoringConfig: effectiveScoringConfig,
        courtCount,
        targetScore: effectiveTargetScore,
        totalRounds: effectiveScheduleMode === 'full_schedule' ? totalRounds : null,
        perCourtQueue:
          effectiveScheduleMode === 'round_by_round' && canUseCourtQueue ? perCourtQueue : false,
        skillBalancing,
        avoidRepeats:
          effectiveScheduleMode === 'americano' || effectiveScheduleMode === 'mexicano'
            ? true
            : avoidRepeats,
        fairBenchRotation:
          effectiveScheduleMode === 'americano' || effectiveScheduleMode === 'mexicano'
            ? true
            : fairBenchRotation,
        players: seeds,
        generateFirstRound: true,
      });

      app.setActiveSnapshot(snapshot);
      setupStep = 1;
      userPickedSport = false;
      perCourtQueue = false;
      clearSelection();
      sessionTitle = '';
      app.navigate('/');
    } catch (err) {
      app.handleError(err);
    } finally {
      busy = false;
    }
  }
</script>

<div class="space-y-4">
  <SegmentedControl
    value={subtab}
    options={[
      { value: 'roster', label: t('roster.title') },
      { value: 'setup', label: t('setup.new') },
    ]}
    onchange={(v) => {
      subtab = v as 'roster' | 'setup';
      if (subtab === 'setup') {
        setupStep = 1;
        userPickedSport = false;
        applySportDefaults(selectedClub?.defaultSport ?? 'badminton', false);
      }
    }}
  />

  {#if subtab === 'roster'}
    <!-- Club selector bar -->
    <div class="flex items-center gap-2">
      {#if clubs.length > 0}
        <Select
          ariaLabel={t('roster.club')}
          bind:value={selectedClubId}
          options={clubOptions}
          class="min-w-0 flex-1"
        />
      {:else}
        <div class="flex h-12 min-w-0 flex-1 items-center rounded-sm border border-border bg-muted px-3 text-sm text-muted-foreground">
          {t('roster.no_club')}
        </div>
      {/if}

      {#if app.isHost && selectedClub}
        <ActionMenu
          variant="outline"
          ariaLabel={t('roster.club_actions')}
          items={[
            {
              id: 'share',
              label: t('lb.share_leaderboard'),
              icon: Share2,
              onclick: () => void copySelectedClubLeaderboardLink(),
            },
            {
              id: 'edit',
              label: t('roster.edit_club'),
              icon: Pencil,
              onclick: openEditClub,
            },
            {
              id: 'new',
              label: t('roster.new_club'),
              icon: Plus,
              dividerBefore: true,
              onclick: openCreateClub,
            },
          ]}
        />
      {:else if !app.isHost && selectedClub}
        <Button
          variant="outline"
          size="icon"
          class="h-12 w-12 shrink-0"
          aria-label={t('lb.copy_link')}
          title={t('lb.copy_link')}
          onclick={() => void copySelectedClubLeaderboardLink()}
        >
          <Share2 size={17} strokeWidth={1.75} />
        </Button>
      {:else if app.isHost}
        <Button variant="outline" size="sm" class="h-12 shrink-0" onclick={openCreateClub}>
          <Plus size={16} />
          <span>{t('roster.new_club')}</span>
        </Button>
      {/if}
    </div>

    {#if selectedClubId}
      <div class="flex items-center gap-2">
        <Input
          bind:value={rosterSearch}
          placeholder={t('common.search')}
          aria-label={t('common.search')}
          class="flex-1"
        />
        <Button
          variant={showArchived ? 'secondary' : 'outline'}
          size="sm"
          onclick={() => (showArchived = !showArchived)}
        >
          <Archive size={16} />
        </Button>
      </div>

      {#if loadingRoster}
        <div class="space-y-2">
          <div class="h-16 animate-pulse rounded-lg bg-muted"></div>
          <div class="h-16 animate-pulse rounded-lg bg-muted"></div>
        </div>
      {:else if filteredRoster.length === 0}
        <Card class="p-6 text-center">
          <p class="text-sm text-muted-foreground">{t('roster.empty')}</p>
        </Card>
      {:else}
        <Card class="divide-y divide-border overflow-hidden">
          {#each filteredRoster as player (player.id)}
            <div class="flex min-h-16 items-center justify-between gap-3 px-4 py-2.5">
              <div class="min-w-0 flex-1">
                <div class="flex items-center gap-2">
                  <p class="truncate text-base font-semibold text-foreground">{player.name}</p>
                  {#if player.isArchived}
                    <Badge variant="secondary">{t('roster.archived')}</Badge>
                  {/if}
                </div>
                <div class="mt-1 flex items-center gap-2 text-xs text-muted-foreground">
                  <span>{player.gender ? t(`gender.${player.gender}`) : t('gender.none')}</span>
                  <span>·</span>
                  <div class="inline-flex items-center gap-1" aria-label="Skill {player.skillLevel} of 5">
                    {#each [1, 2, 3, 4, 5] as dot (dot)}
                      <span
                        class={cn(
                          'h-2 w-2 rounded-full',
                          dot <= player.skillLevel ? 'bg-primary' : 'bg-border',
                        )}
                      ></span>
                    {/each}
                  </div>
                </div>
              </div>

              {#if app.isHost}
                <ActionMenu
                  variant="ghost"
                  ariaLabel={t('roster.player_actions')}
                  items={[
                    {
                      id: 'edit',
                      label: t('common.edit'),
                      icon: Pencil,
                      onclick: () => openEditPlayer(player),
                    },
                    {
                      id: 'archive',
                      label: player.isArchived ? t('roster.unarchive') : t('roster.archive'),
                      icon: Archive,
                      onclick: () => void toggleArchivePlayer(player),
                    },
                    {
                      id: 'delete',
                      label: t('common.delete'),
                      icon: Trash2,
                      destructive: true,
                      dividerBefore: true,
                      onclick: () => (deletingPlayer = player),
                    },
                  ]}
                />
              {/if}
            </div>
          {/each}
        </Card>
      {/if}

      {#if app.isHost}
        <Button class="w-full" onclick={openAddPlayer}>
          <UserPlus size={17} />
          <span>{t('roster.add')}</span>
        </Button>
      {/if}
    {/if}
  {:else}
    <!-- NEW SESSION (3-Step Setup) -->
    {#if !app.isHost}
      <Card class="p-6 text-center">
        <p class="text-sm text-muted-foreground">{t('roster.host_needed')}</p>
        <div class="mt-4">
          <Button onclick={() => (app.pinModalOpen = true)}>
            <Lock size={16} />
            <span>{t('roster.unlock_cta')}</span>
          </Button>
        </div>
      </Card>
    {:else}
      <div class="flex items-center justify-between">
        <h2 class="text-lg font-semibold text-foreground">
          {setupStep === 1 ? t('setup.who') : setupStep === 2 ? t('setup.rules') : t('setup.review')}
        </h2>
        <span class="text-sm font-medium text-muted-foreground">
          {t('setup.step', { n: setupStep, total: 3 })}
        </span>
      </div>

      {#if setupStep === 1}
        <div class="space-y-3">
          {#if clubs.length > 0}
            <Select
              ariaLabel={t('roster.club')}
              bind:value={selectedClubId}
              options={clubOptions}
            />
          {/if}

          <div class="flex items-center justify-between gap-2">
            <div class="flex items-center gap-2">
              <Button variant="outline" size="sm" onclick={selectAllActive}>
                {t('setup.select_all')}
              </Button>
              <Button variant="ghost" size="sm" onclick={clearSelection}>
                {t('setup.clear')}
              </Button>
            </div>
            <Button variant="outline" size="sm" onclick={() => (guestSheetOpen = true)}>
              <UserPlus size={15} />
              <span>{t('setup.guest')}</span>
            </Button>
          </div>

          <Card class="divide-y divide-border overflow-hidden">
            {#each activeRosterPlayers as p (p.id)}
              {@const checked = selectedPlayerIds.has(p.id)}
              <button
                type="button"
                class={cn(
                  'flex min-h-14 w-full items-center justify-between gap-3 px-4 py-2 text-left transition-colors',
                  checked ? 'bg-primary-soft/60' : 'hover:bg-muted/50',
                )}
                onclick={() => toggleSelectPlayer(p.id)}
              >
                <div class="min-w-0">
                  <p class="truncate text-base font-semibold text-foreground">{p.name}</p>
                  <p class="text-xs text-muted-foreground">
                    {p.gender ? t(`gender.${p.gender}`) : t('gender.none')} · Skill {p.skillLevel}
                  </p>
                </div>
                <span
                  class={cn(
                    'flex h-6 w-6 shrink-0 items-center justify-center rounded-sm border',
                    checked
                      ? 'border-primary bg-primary text-primary-foreground'
                      : 'border-input bg-card',
                  )}
                >
                  {#if checked}
                    <Check size={15} strokeWidth={2.5} />
                  {/if}
                </span>
              </button>
            {/each}

            {#each guestPlayers as g (g.tempId)}
              <div class="flex min-h-14 items-center justify-between gap-3 bg-primary-soft/40 px-4 py-2">
                <div class="min-w-0">
                  <div class="flex items-center gap-2">
                    <p class="truncate text-base font-semibold text-foreground">{g.displayName}</p>
                    <Badge variant="default">Guest</Badge>
                  </div>
                  <p class="text-xs text-muted-foreground">
                    {g.gender ? t(`gender.${g.gender}`) : t('gender.none')} · Skill {g.skillLevel}
                  </p>
                </div>
                <button
                  type="button"
                  aria-label={t('common.delete')}
                  class="inline-flex h-11 w-11 items-center justify-center rounded-sm text-muted-foreground hover:text-destructive"
                  onclick={() => (guestPlayers = guestPlayers.filter((x) => x.tempId !== g.tempId))}
                >
                  <Trash2 size={16} />
                </button>
              </div>
            {/each}
          </Card>

          {#if totalSelectedCount > 0 && totalSelectedCount < minPlayersNeeded}
            <Alert variant="warning">
              <AlertTriangle size={18} class="mt-0.5 shrink-0" />
              <p>
                {t('err.insufficient', { required: minPlayersNeeded, active: totalSelectedCount })}
              </p>
            </Alert>
          {/if}

          <div class="flex items-center justify-between gap-3 rounded-lg border border-border bg-card px-4 py-3">
            <div>
              <p class="text-sm font-semibold text-foreground">
                {t('setup.selected', { n: totalSelectedCount })}
              </p>
              <p class="text-xs text-muted-foreground">
                {t('setup.courts_possible', { c: maxPossibleCourts })}
              </p>
            </div>
            <Button disabled={totalSelectedCount < 2} onclick={() => (setupStep = 2)}>
              {t('common.next')}
            </Button>
          </div>
        </div>
      {:else if setupStep === 2}
        <div class="space-y-4">
          <!-- Top-of-card Sport Switcher -->
          <div class="space-y-1.5">
            <span class="text-sm font-semibold text-foreground">{t('setup.sport')}</span>
            <SegmentedControl
              ariaLabel={t('setup.sport')}
              value={sport}
              options={[
                { value: 'badminton', label: t('sport.badminton') },
                { value: 'padel', label: t('sport.padel') },
              ]}
              onchange={(v) => {
                const next = v as Sport;
                if (next !== sport) {
                  userPickedSport = true;
                  applySportDefaults(next, true);
                }
              }}
            />
          </div>

          {#if sport === 'padel'}
            <div class="space-y-1.5">
              <span class="text-sm font-semibold text-foreground">{t('setup.scoring_style')}</span>
              <SegmentedControl
                ariaLabel={t('setup.scoring_style')}
                value={scoringMode}
                options={[
                  { value: 'padel_social', label: t('setup.scoring_social') },
                  { value: 'padel_tournament', label: t('setup.scoring_tournament') },
                ]}
                onchange={(v) => handleScoringStyleChange(v as ScoringMode)}
              />
            </div>
          {/if}

          <div class="space-y-1.5">
            <span class="text-sm font-semibold text-foreground">{t('setup.format')}</span>
            <SegmentedControl
              ariaLabel={t('setup.format')}
              value={format}
              options={[
                { value: 'doubles', label: t('format.doubles') },
                { value: 'singles', label: t('format.singles') },
              ]}
              onchange={(v) => handleFormatChange(v as SessionFormat)}
            />
          </div>

          <div class="space-y-1.5">
            <span class="text-sm font-semibold text-foreground">{t('setup.gender_rule')}</span>
            <SegmentedControl
              ariaLabel={t('setup.gender_rule')}
              value={genderRule}
              options={[
                { value: 'any', label: t('rule.any') },
                { value: 'mixed', label: t('rule.mixed') },
                { value: 'mens', label: t('rule.mens') },
                { value: 'womens', label: t('rule.womens') },
              ]}
              onchange={(v) => (genderRule = v as GenderRule)}
            />
            <p class="text-xs text-muted-foreground">{t('setup.gender_help')}</p>
          </div>

          <!-- Courts Stepper -->
          <Card class="flex items-center justify-between p-4">
            <div>
              <p class="text-sm font-semibold text-foreground">{t('setup.courts')}</p>
              <p class="text-xs text-muted-foreground">
                {t('setup.courts_used', { n: totalSelectedCount, c: usableCourts })}
              </p>
            </div>
            <div class="flex items-center gap-2">
              <button
                type="button"
                aria-label="-1"
                disabled={courtCount <= 1}
                class="flex h-12 w-12 items-center justify-center rounded-md border border-border bg-card hover:bg-muted disabled:opacity-40"
                onclick={() => (courtCount = Math.max(1, courtCount - 1))}
              >
                <Minus size={18} />
              </button>
              <span class="w-8 text-center text-lg font-bold tabular-nums">{courtCount}</span>
              <button
                type="button"
                aria-label="+1"
                disabled={courtCount >= 6}
                class="flex h-12 w-12 items-center justify-center rounded-md border border-border bg-card hover:bg-muted disabled:opacity-40"
                onclick={() => (courtCount = Math.min(6, courtCount + 1))}
              >
                <Plus size={18} />
              </button>
            </div>
          </Card>

          <!-- Schedule Mode (5 cards) -->
          <div class="space-y-2">
            <span class="text-sm font-semibold text-foreground">{t('setup.schedule_mode')}</span>
            <div class="space-y-2">
              {#each [
                {
                  id: 'round_by_round',
                  title: t('mode.round'),
                  desc: t('mode.round_desc'),
                  disabled: false,
                  disabledHint: '',
                },
                {
                  id: 'americano',
                  title: t('mode.americano'),
                  desc:
                    scoringMode === 'padel_tournament'
                      ? t('mode.americano_desc_tourney')
                      : t('mode.americano_desc'),
                  disabled: false,
                  disabledHint: '',
                },
                {
                  id: 'mexicano',
                  title: t('mode.mexicano'),
                  desc: t('mode.mexicano_desc'),
                  disabled: format === 'singles',
                  disabledHint: t('mode.mexicano_disabled'),
                },
                {
                  id: 'full_schedule',
                  title: t('mode.full'),
                  desc: t('mode.full_desc'),
                  disabled: false,
                  disabledHint: '',
                },
                {
                  id: 'court_queue',
                  title: t('mode.court_queue'),
                  desc: t('mode.court_queue_desc'),
                  disabled: !canUseCourtQueue,
                  disabledHint: t('mode.court_queue_disabled'),
                },
              ] as m (m.id)}
                {@const active =
                  m.id === 'court_queue'
                    ? scheduleMode === 'round_by_round' && perCourtQueue
                    : m.id === 'round_by_round'
                      ? scheduleMode === 'round_by_round' && !perCourtQueue
                      : scheduleMode === m.id}
                <button
                  type="button"
                  disabled={m.disabled}
                  aria-disabled={m.disabled ? 'true' : undefined}
                  class={cn(
                    'flex min-h-16 w-full items-center justify-between gap-3 rounded-lg border px-4 py-3 text-left transition-colors',
                    m.disabled && 'pointer-events-none opacity-50',
                    active
                      ? 'border-primary bg-primary-soft/60'
                      : 'border-border bg-card hover:bg-muted/40',
                  )}
                  onclick={() => {
                    if (m.disabled) return;
                    if (m.id === 'court_queue') {
                      scheduleMode = 'round_by_round';
                      perCourtQueue = true;
                    } else {
                      scheduleMode = m.id as ScheduleMode;
                      perCourtQueue = false;
                    }
                    if (m.id === 'americano' || m.id === 'mexicano') {
                      avoidRepeats = true;
                      fairBenchRotation = true;
                      if (sport === 'badminton' && targetPreset === '21') {
                        targetPreset = 'custom';
                        customTargetScore = 32;
                      }
                    }
                  }}
                >
                  <div class="min-w-0">
                    <p class="text-sm font-semibold text-foreground">{m.title}</p>
                    <p class="text-xs text-muted-foreground">{m.desc}</p>
                    {#if m.disabled && m.disabledHint}
                      <p class="mt-0.5 text-xs font-medium text-muted-foreground">
                        {m.disabledHint}
                      </p>
                    {/if}
                  </div>
                  <span
                    class={cn(
                      'h-5 w-5 shrink-0 rounded-full border-2',
                      active ? 'border-primary bg-primary' : 'border-input',
                    )}
                  ></span>
                </button>
              {/each}
            </div>
          </div>

          {#if scheduleMode === 'full_schedule'}
            <Card class="flex items-center justify-between p-4">
              <p class="text-sm font-semibold text-foreground">{t('setup.rounds')}</p>
              <div class="flex items-center gap-2">
                <button
                  type="button"
                  disabled={totalRounds <= 1}
                  class="flex h-11 w-11 items-center justify-center rounded-md border border-border bg-card hover:bg-muted disabled:opacity-40"
                  onclick={() => (totalRounds = Math.max(1, totalRounds - 1))}
                >
                  <Minus size={18} />
                </button>
                <span class="w-8 text-center text-base font-bold tabular-nums">{totalRounds}</span>
                <button
                  type="button"
                  disabled={totalRounds >= 20}
                  class="flex h-11 w-11 items-center justify-center rounded-md border border-border bg-card hover:bg-muted disabled:opacity-40"
                  onclick={() => (totalRounds = Math.min(20, totalRounds + 1))}
                >
                  <Plus size={18} />
                </button>
              </div>
            </Card>
          {/if}

          <!-- Target Score or Tournament Match Format -->
          {#if scoringMode === 'padel_tournament'}
            <div class="space-y-4">
              <div class="space-y-2">
                <span class="text-sm font-semibold text-foreground">{t('setup.match_format')}</span>
                <Card class="divide-y divide-border overflow-hidden">
                  {#each [
                    {
                      id: 'short_set' as PadelMatchFormat,
                      title: t('setup.format_short'),
                      hint: t('setup.format_short_hint'),
                    },
                    {
                      id: 'one_set' as PadelMatchFormat,
                      title: t('setup.format_one'),
                      hint: t('setup.format_one_hint'),
                    },
                    {
                      id: 'best_of_3' as PadelMatchFormat,
                      title: t('setup.format_bo3'),
                      hint: t('setup.format_bo3_hint'),
                    },
                  ] as fmt (fmt.id)}
                    {@const active = matchFormat === fmt.id}
                    <button
                      type="button"
                      role="radio"
                      aria-checked={active}
                      class={cn(
                        'flex min-h-16 w-full items-center justify-between gap-3 px-4 py-3 text-left transition-colors',
                        active ? 'bg-primary-soft/60' : 'hover:bg-muted/40',
                      )}
                      onclick={() => (matchFormat = fmt.id)}
                    >
                      <div class="min-w-0">
                        <p class="text-sm font-semibold text-foreground">{fmt.title}</p>
                        <p class="text-xs text-muted-foreground">{fmt.hint}</p>
                      </div>
                      <span
                        class={cn(
                          'h-5 w-5 shrink-0 rounded-full border-2',
                          active ? 'border-primary bg-primary' : 'border-input',
                        )}
                      ></span>
                    </button>
                  {/each}
                </Card>
              </div>

              <div class="space-y-1.5">
                <span class="text-sm font-semibold text-foreground">{t('setup.deuce_rule')}</span>
                <SegmentedControl
                  ariaLabel={t('setup.deuce_rule')}
                  value={deuceRule}
                  options={[
                    { value: 'golden_point', label: t('setup.deuce_golden') },
                    { value: 'advantage', label: t('setup.deuce_advantage') },
                  ]}
                  onchange={(v) => (deuceRule = v as PadelDeuceRule)}
                />
                <p class="text-xs text-muted-foreground">
                  {deuceRule === 'golden_point'
                    ? t('setup.deuce_golden_hint')
                    : t('setup.deuce_advantage_hint')}
                </p>
              </div>

              {#if matchFormat === 'best_of_3'}
                <Card class="overflow-hidden">
                  <div class="flex min-h-14 items-center justify-between gap-3 px-4 py-2.5">
                    <div class="min-w-0">
                      <p class="text-sm font-medium text-foreground">{t('setup.super_tiebreak')}</p>
                      <p class="text-xs text-muted-foreground">{t('setup.super_tiebreak_hint')}</p>
                    </div>
                    <Switch
                      checked={superTiebreakSet3}
                      label={t('setup.super_tiebreak')}
                      onchange={(v) => (superTiebreakSet3 = v)}
                    />
                  </div>
                </Card>
              {/if}
            </div>
          {:else}
            <div class="space-y-2">
              <span class="text-sm font-semibold text-foreground">
                {scoringMode === 'padel_social' || isPointsScheduleLocked
                  ? t('setup.target_americano')
                  : t('setup.target')}
              </span>
              <div
                role="tablist"
                aria-label={scoringMode === 'padel_social' || isPointsScheduleLocked
                  ? t('setup.target_americano')
                  : t('setup.target')}
                class="inline-flex w-full items-center gap-1 rounded-md bg-muted p-1"
              >
                {#each sportTargetPresets as preset (preset)}
                  {@const active = targetPreset === preset}
                  <button
                    type="button"
                    role="tab"
                    aria-selected={active}
                    class={cn(
                      'min-h-[44px] min-w-0 flex-1 rounded-sm px-1.5 text-sm font-semibold tabular-nums transition-colors',
                      active
                        ? 'bg-card text-foreground shadow-sm'
                        : 'text-muted-foreground hover:text-foreground',
                    )}
                    onclick={() => (targetPreset = preset)}
                  >
                    {preset}
                  </button>
                {/each}
                <button
                  type="button"
                  role="tab"
                  aria-selected={targetPreset === 'custom'}
                  class={cn(
                    'min-h-[44px] shrink-0 rounded-sm px-2.5 text-xs font-semibold transition-colors sm:px-3 sm:text-sm',
                    targetPreset === 'custom'
                      ? 'bg-card text-foreground shadow-sm'
                      : 'text-muted-foreground hover:text-foreground',
                  )}
                  onclick={() => (targetPreset = 'custom')}
                >
                  {t('setup.target_custom')}
                </button>
              </div>
              {#if targetPreset === 'custom'}
                <Input
                  type="number"
                  inputmode="numeric"
                  min={1}
                  max={99}
                  bind:value={customTargetScore}
                />
              {/if}
              {#if scoringMode === 'padel_social'}
                <div class="space-y-0.5 text-xs text-muted-foreground">
                  {#if isPointsScheduleLocked}
                    <p>{t('setup.social_auto_hint')}</p>
                  {/if}
                  {#if resolvedTargetScore % 2 === 0}
                    <p>{t('setup.social_draw_hint')}</p>
                  {/if}
                </div>
              {/if}
            </div>
          {/if}

          <!-- Rules Switches -->
          <Card class="divide-y divide-border overflow-hidden">
            <div class="flex min-h-14 items-center justify-between gap-3 px-4 py-2">
              <span class="text-sm font-medium text-foreground">{t('setup.skill_balance')}</span>
              <Switch
                checked={skillBalancing}
                label={t('setup.skill_balance')}
                onchange={(v) => (skillBalancing = v)}
              />
            </div>
            <div class="flex min-h-14 items-center justify-between gap-3 px-4 py-2">
              <div>
                <span class="text-sm font-medium text-foreground">{t('setup.avoid_repeats')}</span>
                {#if isPointsScheduleLocked}
                  <p class="flex items-center gap-1 text-xs text-muted-foreground">
                    <Lock size={12} />
                    <span>{t('setup.required_americano')}</span>
                  </p>
                {/if}
              </div>
              <Switch
                checked={isPointsScheduleLocked ? true : avoidRepeats}
                disabled={isPointsScheduleLocked}
                label={t('setup.avoid_repeats')}
                onchange={(v) => (avoidRepeats = v)}
              />
            </div>
            <div class="flex min-h-14 items-center justify-between gap-3 px-4 py-2">
              <div>
                <span class="text-sm font-medium text-foreground">{t('setup.fair_bench')}</span>
                {#if isPointsScheduleLocked}
                  <p class="flex items-center gap-1 text-xs text-muted-foreground">
                    <Lock size={12} />
                    <span>{t('setup.required_americano')}</span>
                  </p>
                {/if}
              </div>
              <Switch
                checked={isPointsScheduleLocked ? true : fairBenchRotation}
                disabled={isPointsScheduleLocked}
                label={t('setup.fair_bench')}
                onchange={(v) => (fairBenchRotation = v)}
              />
            </div>
          </Card>

          <div class="grid grid-cols-2 gap-2.5 pt-2">
            <Button variant="outline" onclick={() => (setupStep = 1)}>
              {t('common.back')}
            </Button>
            <Button disabled={totalSelectedCount < minPlayersNeeded} onclick={goToStep3}>
              {t('common.next')}
            </Button>
          </div>
        </div>
      {:else}
        <!-- Step 3: Review & Start -->
        <div class="space-y-4">
          <div class="space-y-1.5">
            <label for="session-title" class="text-sm font-semibold text-foreground">
              {t('setup.session_title')}
            </label>
            <Input id="session-title" bind:value={sessionTitle} maxlength={120} />
          </div>

          <Card class="divide-y divide-border overflow-hidden">
            <button
              type="button"
              class="flex min-h-14 w-full items-start justify-between gap-3 px-4 py-3 text-left hover:bg-muted/40"
              onclick={() => (setupStep = 2)}
            >
              <span class="shrink-0 text-sm text-muted-foreground">{t('setup.sport')}</span>
              <span class="min-w-0 break-words text-right text-sm font-semibold text-foreground">
                {t(`sport.${sport}`)}
              </span>
            </button>
            {#if sport === 'padel'}
              <button
                type="button"
                class="flex min-h-14 w-full items-start justify-between gap-3 px-4 py-3 text-left hover:bg-muted/40"
                onclick={() => (setupStep = 2)}
              >
                <span class="shrink-0 text-sm text-muted-foreground">{t('setup.review_scoring')}</span>
                <span class="min-w-0 break-words text-right text-sm font-semibold text-foreground">
                  {scoringMode === 'padel_tournament'
                    ? t('setup.scoring_tournament')
                    : t('setup.scoring_social')}
                </span>
              </button>
            {/if}
            {#if scoringMode === 'padel_tournament'}
              <button
                type="button"
                class="flex min-h-14 w-full items-start justify-between gap-3 px-4 py-3 text-left hover:bg-muted/40"
                onclick={() => (setupStep = 2)}
              >
                <span class="shrink-0 text-sm text-muted-foreground">{t('setup.match_format')}</span>
                <span class="min-w-0 break-words text-right text-sm font-semibold text-foreground">
                  {matchFormat === 'short_set'
                    ? t('setup.format_short')
                    : matchFormat === 'best_of_3'
                      ? t('setup.format_bo3')
                      : t('setup.format_one')}
                  <span class="block text-xs font-normal text-muted-foreground">
                    {t('setup.deuce_rule')}: {deuceRule === 'golden_point'
                      ? t('setup.deuce_golden')
                      : t('setup.deuce_advantage')}{matchFormat === 'best_of_3' && superTiebreakSet3
                      ? ` · ${t('setup.super_tiebreak')}`
                      : ''}
                  </span>
                </span>
              </button>
            {:else}
              <button
                type="button"
                class="flex min-h-14 w-full items-start justify-between gap-3 px-4 py-3 text-left hover:bg-muted/40"
                onclick={() => (setupStep = 2)}
              >
                <span class="shrink-0 text-sm text-muted-foreground">
                  {scoringMode === 'padel_social' || isPointsScheduleLocked
                    ? t('setup.target_americano')
                    : t('setup.target')}
                </span>
                <span class="min-w-0 break-words text-right text-sm font-semibold text-foreground tabular-nums">
                  {resolvedTargetScore} pts
                </span>
              </button>
            {/if}
            <button
              type="button"
              class="flex min-h-14 w-full items-start justify-between gap-3 px-4 py-3 text-left hover:bg-muted/40"
              onclick={() => (setupStep = 2)}
            >
              <span class="shrink-0 text-sm text-muted-foreground">{t('setup.schedule_mode')}</span>
              <span class="min-w-0 break-words text-right text-sm font-semibold text-foreground">
                {perCourtQueue
                  ? t('mode.court_queue')
                  : scheduleMode === 'round_by_round'
                    ? t('mode.round')
                    : scheduleMode === 'full_schedule'
                      ? `${t('mode.full')} (${totalRounds})`
                      : scheduleMode === 'mexicano'
                        ? t('mode.mexicano')
                        : t('mode.americano')}
              </span>
            </button>
            <button
              type="button"
              class="flex min-h-14 w-full items-start justify-between gap-3 px-4 py-3 text-left hover:bg-muted/40"
              onclick={() => (setupStep = 2)}
            >
              <span class="shrink-0 text-sm text-muted-foreground">{t('setup.format')}</span>
              <span class="min-w-0 break-words text-right text-sm font-semibold text-foreground">
                {t(`format.${format}`)} · {t(`rule.${genderRule}`)}
              </span>
            </button>
            <button
              type="button"
              class="flex min-h-14 w-full items-start justify-between gap-3 px-4 py-3 text-left hover:bg-muted/40"
              onclick={() => (setupStep = 2)}
            >
              <span class="shrink-0 text-sm text-muted-foreground">{t('setup.courts')}</span>
              <span class="min-w-0 break-words text-right text-sm font-semibold text-foreground">
                {usableCourts} ({courtCount} max)
              </span>
            </button>
            <button
              type="button"
              class="flex min-h-14 w-full items-start justify-between gap-3 px-4 py-3 text-left hover:bg-muted/40"
              onclick={() => (setupStep = 1)}
            >
              <span class="shrink-0 text-sm text-muted-foreground">{t('players.title')}</span>
              <span class="min-w-0 break-words text-right text-sm font-semibold text-foreground">
                {t('setup.selected', { n: totalSelectedCount })}
              </span>
            </button>
          </Card>

          <div class="grid grid-cols-2 gap-2.5 pt-2">
            <Button variant="outline" disabled={busy} onclick={() => (setupStep = 2)}>
              {t('common.back')}
            </Button>
            <Button disabled={busy} onclick={() => void createAndStartSession()}>
              {perCourtQueue
                ? t('setup.start_session')
                : scheduleMode === 'full_schedule'
                  ? t('setup.generate_schedule')
                  : t('setup.generate')}
            </Button>
          </div>
        </div>
      {/if}
    {/if}
  {/if}
</div>

<!-- Create / Edit Club Sheet -->
<Sheet
  open={clubSheetOpen}
  title={editingClub ? t('roster.edit_club') : t('roster.new_club')}
  onClose={closeClubSheet}
>
  <form
    class="space-y-4"
    onsubmit={(e) => {
      e.preventDefault();
      void saveClubForm();
    }}
  >
    <div class="space-y-1.5">
      <label for="club-form-name" class="text-sm font-medium text-foreground">
        {t('roster.club_name')}
      </label>
      <Input id="club-form-name" bind:value={clubFormName} maxlength={80} required />
    </div>
    <div class="space-y-1.5">
      <span class="text-sm font-medium text-foreground">{t('roster.club_sport')}</span>
      <SegmentedControl
        ariaLabel={t('roster.club_sport')}
        value={clubFormDefaultSport}
        options={[
          { value: 'badminton', label: t('sport.badminton') },
          { value: 'padel', label: t('sport.padel') },
        ]}
        onchange={(v) => (clubFormDefaultSport = v as Sport)}
      />
      <p class="text-xs text-muted-foreground">{t('roster.club_sport_help')}</p>
    </div>
    <div class="space-y-1.5">
      <label for="club-form-currency" class="text-sm font-medium text-foreground">
        {t('cost.currency')}
      </label>
      <Select
        id="club-form-currency"
        ariaLabel={t('cost.currency')}
        bind:value={clubFormCurrency}
        options={currencyOptions}
      />
    </div>
    <div class="grid grid-cols-2 gap-2.5 pt-1">
      <Button type="button" variant="outline" class="h-12 w-full" disabled={busy} onclick={closeClubSheet}>
        {t('common.cancel')}
      </Button>
      <Button type="submit" class="h-12 w-full" disabled={clubFormSaveDisabled}>
        {t('common.save')}
      </Button>
    </div>
  </form>
</Sheet>

<!-- Add / Edit Player Sheet -->
<Sheet
  open={playerSheetOpen}
  title={editingPlayer ? t('roster.edit_player') : t('roster.add')}
  onClose={() => (playerSheetOpen = false)}
>
  <div class="space-y-4">
    {#if !editingPlayer}
      <SegmentedControl
        value={playerSheetMode}
        options={[
          { value: 'single', label: t('roster.add') },
          { value: 'bulk', label: t('roster.bulk') },
        ]}
        onchange={(v) => (playerSheetMode = v as 'single' | 'bulk')}
      />
    {/if}

    {#if playerSheetMode === 'bulk' && !editingPlayer}
      <div class="space-y-2">
        <p class="text-xs text-muted-foreground">{t('roster.bulk_hint')}</p>
        <textarea
          bind:value={bulkNames}
          rows={7}
          placeholder="Andi&#10;Budi&#10;Citra&#10;Dewi"
          class="w-full rounded-sm border border-input bg-card p-3 text-base text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        ></textarea>
      </div>
    {:else}
      <div class="space-y-3">
        <div class="space-y-1.5">
          <label for="player-name" class="text-sm font-medium text-foreground">
            {t('roster.name')}
          </label>
          <Input id="player-name" bind:value={formName} maxlength={60} required />
        </div>
        <div class="space-y-1.5">
          <span class="text-sm font-medium text-foreground">{t('roster.gender')}</span>
          <SegmentedControl
            value={formGender}
            options={[
              { value: 'M', label: t('gender.M') },
              { value: 'F', label: t('gender.F') },
              { value: 'none', label: t('gender.none') },
            ]}
            onchange={(v) => (formGender = v)}
          />
        </div>
        <div class="space-y-1.5">
          <div class="flex items-center justify-between">
            <span class="text-sm font-medium text-foreground">{t('roster.skill')}</span>
            <span class="text-xs text-muted-foreground">
              {formSkill <= 2 ? t('skill.1_2') : formSkill === 3 ? t('skill.3') : t('skill.4_5')}
            </span>
          </div>
          <div class="grid grid-cols-5 gap-1.5">
            {#each [1, 2, 3, 4, 5] as lvl (lvl)}
              <button
                type="button"
                class={cn(
                  'h-11 rounded-sm border text-sm font-semibold transition-colors',
                  formSkill === lvl
                    ? 'border-primary bg-primary-soft text-primary-ink'
                    : 'border-border bg-card text-foreground',
                )}
                onclick={() => (formSkill = lvl)}
              >
                {lvl}
              </button>
            {/each}
          </div>
        </div>
      </div>
    {/if}
  </div>

  {#snippet footer()}
    <Button
      class="w-full"
      disabled={busy ||
        (playerSheetMode === 'single' ? !formName.trim() : !bulkNames.trim())}
      onclick={() => void savePlayerForm()}
    >
      {t('common.save')}
    </Button>
  {/snippet}
</Sheet>

<!-- Add Guest to Setup Sheet -->
<Sheet open={guestSheetOpen} title={t('setup.guest')} onClose={() => (guestSheetOpen = false)}>
  <form
    class="space-y-3"
    onsubmit={(e) => {
      e.preventDefault();
      addGuestToSetup();
    }}
  >
    <Input bind:value={guestName} placeholder={t('roster.name')} maxlength={60} required />
    <SegmentedControl
      value={guestGender}
      options={[
        { value: 'M', label: t('gender.M') },
        { value: 'F', label: t('gender.F') },
        { value: 'none', label: t('gender.none') },
      ]}
      onchange={(v) => (guestGender = v)}
    />
    <div class="grid grid-cols-5 gap-1.5">
      {#each [1, 2, 3, 4, 5] as lvl (lvl)}
        <button
          type="button"
          class={cn(
            'h-11 rounded-sm border text-sm font-semibold transition-colors',
            guestSkill === lvl
              ? 'border-primary bg-primary-soft text-primary-ink'
              : 'border-border bg-card text-foreground',
          )}
          onclick={() => (guestSkill = lvl)}
        >
          {lvl}
        </button>
      {/each}
    </div>
    <Button type="submit" class="w-full" disabled={!guestName.trim()}>
      {t('setup.guest')}
    </Button>
  </form>
</Sheet>

<ConfirmDialog
  open={deletingPlayer !== null}
  title={t('common.delete')}
  description={deletingPlayer ? `${deletingPlayer.name}` : ''}
  confirmLabel={t('common.delete')}
  destructive
  {busy}
  onConfirm={() => void confirmDeletePlayer()}
  onCancel={() => (deletingPlayer = null)}
/>
