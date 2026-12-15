<script lang="ts">
  import { AlertTriangle, Minus, Plus } from 'lucide-svelte';
  import { api } from '$lib/api/client';
  import { t } from '$lib/i18n/index.svelte';
  import { app } from '$lib/stores/app.svelte';
  import type { MatchDto, ScheduleMode, SessionPlayerDto } from '$shared/types';
  import Alert from './ui/Alert.svelte';
  import Button from './ui/Button.svelte';
  import Sheet from './ui/Sheet.svelte';
  import Switch from './ui/Switch.svelte';

  interface Props {
    open: boolean;
    match: MatchDto | null;
    playersMap: Map<string, SessionPlayerDto>;
    scheduleMode: ScheduleMode;
    targetScore: number;
    onClose: () => void;
    onSaved: () => Promise<void>;
  }

  let {
    open,
    match,
    playersMap,
    scheduleMode,
    targetScore,
    onClose,
    onSaved,
  }: Props = $props();

  let scoreA = $state(0);
  let scoreB = $state(0);
  let allowOverride = $state(false);
  let busy = $state(false);
  let validationError = $state<string | null>(null);

  const presets = $derived(
    scheduleMode === 'americano'
      ? [0, Math.floor(targetScore / 4), Math.floor(targetScore / 2), targetScore]
      : [11, 15, 19, 21, 30],
  );

  $effect(() => {
    if (open && match) {
      scoreA = match.teamAScore ?? 0;
      scoreB = match.teamBScore ?? 0;
      allowOverride =
        scheduleMode === 'americano' &&
        match.teamAScore !== null &&
        match.teamBScore !== null &&
        match.teamAScore + match.teamBScore !== targetScore;
      validationError = null;
      busy = false;
    }
  });

  function teamNames(ids: string[]): string {
    return ids.map((id) => playersMap.get(id)?.displayName ?? '—').join(' & ');
  }

  function setTeamA(next: number) {
    const clamped = Math.max(0, Math.min(99, next));
    scoreA = clamped;
    if (scheduleMode === 'americano' && !allowOverride) {
      scoreB = Math.max(0, targetScore - clamped);
    }
    validationError = null;
  }

  function setTeamB(next: number) {
    const clamped = Math.max(0, Math.min(99, next));
    scoreB = clamped;
    if (scheduleMode === 'americano' && !allowOverride) {
      scoreA = Math.max(0, targetScore - clamped);
    }
    validationError = null;
  }

  async function save() {
    if (!match || busy) return;
    if (scheduleMode === 'americano') {
      if (!allowOverride && scoreA + scoreB !== targetScore) {
        validationError = t('score.must_sum', { total: targetScore });
        return;
      }
    } else if (scoreA === scoreB) {
      validationError = t('score.no_tie');
      return;
    }

    busy = true;
    validationError = null;
    try {
      await api.saveMatchScore(match.id, {
        teamAScore: scoreA,
        teamBScore: scoreB,
        allowAmericanoOverride: scheduleMode === 'americano' ? allowOverride : undefined,
      });
      await onSaved();
      app.toast(t('score.saved'), 'success');
      onClose();
    } catch (err) {
      app.handleError(err);
    } finally {
      busy = false;
    }
  }
</script>

<Sheet
  {open}
  title={match ? `${t('live.court', { n: match.courtNumber })} · ${t('score.title')}` : t('score.title')}
  {onClose}
>
  {#if match}
    <div class="space-y-5">
      {#if validationError}
        <Alert variant="destructive">
          <AlertTriangle size={18} class="mt-0.5 shrink-0" />
          <p>{validationError}</p>
        </Alert>
      {/if}

      <div class="grid grid-cols-2 gap-3">
        <!-- Team A -->
        <div class="flex flex-col items-center rounded-lg border border-border bg-background p-3">
          <span class="text-xs font-medium text-muted-foreground">{t('live.team_a')}</span>
          <p class="mt-1 line-clamp-2 min-h-[2.5rem] text-center text-sm font-semibold text-foreground">
            {teamNames(match.teamA)}
          </p>
          <div class="my-3 text-[44px] font-extrabold leading-none text-foreground tabular-nums">
            {scoreA}
          </div>
          <div class="flex items-center gap-2">
            <button
              type="button"
              aria-label="{t('live.team_a')} -1"
              class="flex h-[52px] w-[56px] items-center justify-center rounded-md border border-border bg-card text-foreground hover:bg-muted active:bg-primary-soft"
              onclick={() => setTeamA(scoreA - 1)}
            >
              <Minus size={20} strokeWidth={2} />
            </button>
            <button
              type="button"
              aria-label="{t('live.team_a')} +1"
              class="flex h-[52px] w-[56px] items-center justify-center rounded-md border border-primary bg-primary text-primary-foreground hover:bg-primary/90"
              onclick={() => setTeamA(scoreA + 1)}
            >
              <Plus size={20} strokeWidth={2} />
            </button>
          </div>
          <div class="mt-3 flex flex-wrap justify-center gap-1.5">
            {#each presets as preset (preset)}
              <button
                type="button"
                class="min-h-[36px] min-w-[38px] rounded-full border border-border bg-card px-2.5 text-xs font-semibold text-foreground hover:bg-muted"
                onclick={() => setTeamA(preset)}
              >
                {preset}
              </button>
            {/each}
          </div>
        </div>

        <!-- Team B -->
        <div class="flex flex-col items-center rounded-lg border border-border bg-background p-3">
          <span class="text-xs font-medium text-muted-foreground">{t('live.team_b')}</span>
          <p class="mt-1 line-clamp-2 min-h-[2.5rem] text-center text-sm font-semibold text-foreground">
            {teamNames(match.teamB)}
          </p>
          <div class="my-3 text-[44px] font-extrabold leading-none text-foreground tabular-nums">
            {scoreB}
          </div>
          <div class="flex items-center gap-2">
            <button
              type="button"
              aria-label="{t('live.team_b')} -1"
              class="flex h-[52px] w-[56px] items-center justify-center rounded-md border border-border bg-card text-foreground hover:bg-muted active:bg-primary-soft"
              onclick={() => setTeamB(scoreB - 1)}
            >
              <Minus size={20} strokeWidth={2} />
            </button>
            <button
              type="button"
              aria-label="{t('live.team_b')} +1"
              class="flex h-[52px] w-[56px] items-center justify-center rounded-md border border-primary bg-primary text-primary-foreground hover:bg-primary/90"
              onclick={() => setTeamB(scoreB + 1)}
            >
              <Plus size={20} strokeWidth={2} />
            </button>
          </div>
          <div class="mt-3 flex flex-wrap justify-center gap-1.5">
            {#each presets as preset (preset)}
              <button
                type="button"
                class="min-h-[36px] min-w-[38px] rounded-full border border-border bg-card px-2.5 text-xs font-semibold text-foreground hover:bg-muted"
                onclick={() => setTeamB(preset)}
              >
                {preset}
              </button>
            {/each}
          </div>
        </div>
      </div>

      {#if scheduleMode === 'americano'}
        <div class="flex min-h-12 items-center justify-between gap-3 rounded-md border border-border bg-card px-3.5 py-2">
          <div>
            <p class="text-sm font-medium text-foreground">{t('score.allow_override')}</p>
            <p class="text-xs text-muted-foreground">
              {t('setup.target_americano')}: {targetScore}
            </p>
          </div>
          <Switch
            checked={allowOverride}
            label={t('score.allow_override')}
            onchange={(v) => {
              allowOverride = v;
              validationError = null;
            }}
          />
        </div>
      {/if}
    </div>
  {/if}

  {#snippet footer()}
    <div class="flex items-center gap-2">
      <Button
        variant="ghost"
        size="sm"
        disabled={busy}
        onclick={() => {
          scoreA = 0;
          scoreB = 0;
          validationError = null;
        }}
      >
        {t('score.clear')}
      </Button>
      <Button class="flex-1" disabled={busy} onclick={() => void save()}>
        {t('score.save')}
      </Button>
    </div>
  {/snippet}
</Sheet>
