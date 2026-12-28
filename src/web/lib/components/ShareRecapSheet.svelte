<script lang="ts">
  import { Download, Share2 } from 'lucide-svelte';
  import { computePlayerSessionRecap } from '$shared/recap/compute';
  import {
    RECAP_CANVAS_HEIGHT,
    RECAP_CANVAS_WIDTH,
    type RecapBackgroundMode,
    type RecapStyleId,
    type ShareCardOptions,
  } from '$shared/recap/types';
  import type { SessionSnapshotDto } from '$shared/types';
  import { i18n, t } from '$lib/i18n/index.svelte';
  import { app } from '$lib/stores/app.svelte';
  import { cn } from '$lib/utils';
  import {
    getVibeI18nKeys,
    renderRecapToCanvas,
    type RecapRenderLabels,
  } from '$lib/recap/canvas-renderer';
  import {
    canShareRecapFiles,
    downloadRecapImage,
    shareRecapImage,
  } from '$lib/recap/export';
  import { RECAP_STYLES } from '$lib/recap/themes';
  import Button from '$lib/components/ui/Button.svelte';
  import SegmentedControl from '$lib/components/ui/SegmentedControl.svelte';
  import Select from '$lib/components/ui/Select.svelte';
  import Sheet from '$lib/components/ui/Sheet.svelte';

  interface Props {
    open: boolean;
    snapshot: SessionSnapshotDto | null;
    initialPlayerId?: string | null;
    onClose: () => void;
  }

  let { open, snapshot, initialPlayerId = null, onClose }: Props = $props();

  let selectedPlayerId = $state<string>('');
  let styleId = $state<RecapStyleId>('noir_volt');
  let backgroundMode = $state<RecapBackgroundMode>('poster');
  let previewCanvas = $state<HTMLCanvasElement | null>(null);
  let exporting = $state(false);
  let supportsNativeShare = $state(false);

  const eligiblePlayers = $derived.by(() => {
    if (!snapshot) return [];
    return snapshot.leaderboard.filter((row) => row.gamesPlayed > 0);
  });

  const playerOptions = $derived.by(() => {
    if (!snapshot) return [];
    const winSuffix = i18n.locale === 'id' ? 'M' : 'W';
    const drawSuffix = i18n.locale === 'id' ? 'S' : 'D';
    const lossSuffix = i18n.locale === 'id' ? 'K' : 'L';
    const isPointsMode =
      (snapshot.session.scheduleMode === 'americano' ||
        snapshot.session.scheduleMode === 'mexicano') &&
      snapshot.session.scoringMode !== 'padel_tournament';
    return eligiblePlayers.map((row, idx) => {
      const rank = computePlayerSessionRecap(snapshot, row.sessionPlayerId)?.rank ?? idx + 1;
      const record =
        row.draws > 0
          ? `${row.wins}${winSuffix}–${row.draws}${drawSuffix}–${row.losses}${lossSuffix}`
          : `${row.wins}${winSuffix}–${row.losses}${lossSuffix}`;
      return {
        value: row.sessionPlayerId,
        label: row.displayName,
        meta: isPointsMode
          ? `#${rank} · ${row.americanoPoints} pts · ${record}`
          : `#${rank} · ${record}`,
      };
    });
  });

  // Sync selected player whenever the sheet opens or initialPlayerId changes
  $effect(() => {
    if (!open) return;
    supportsNativeShare = canShareRecapFiles();
    if (
      initialPlayerId &&
      eligiblePlayers.some((p) => p.sessionPlayerId === initialPlayerId)
    ) {
      selectedPlayerId = initialPlayerId;
    } else if (!eligiblePlayers.some((p) => p.sessionPlayerId === selectedPlayerId)) {
      selectedPlayerId = eligiblePlayers[0]?.sessionPlayerId ?? '';
    }
  });

  const recap = $derived.by(() => {
    if (!snapshot || !selectedPlayerId) return null;
    return computePlayerSessionRecap(snapshot, selectedPlayerId);
  });

  const shareOptions = $derived<ShareCardOptions>({
    style: styleId,
    background: backgroundMode,
    locale: i18n.locale,
  });

  const sportPillKey = $derived.by(() => {
    if (!recap) return 'recap.pill.badminton';
    if (recap.sport === 'badminton') return 'recap.pill.badminton';
    if (recap.scoringMode === 'padel_tournament') return 'recap.pill.padel_tourney';
    if (recap.scheduleMode === 'americano') return 'recap.pill.padel_americano';
    if (recap.scheduleMode === 'mexicano') return 'recap.pill.padel_mexicano';
    return 'recap.pill.padel_social';
  });

  const renderLabels = $derived.by<RecapRenderLabels>(() => {
    const vibeKeys = getVibeI18nKeys(recap?.vibeKey ?? null);
    const total = recap?.totalRankedPlayers ?? 0;
    const streak =
      recap && recap.longestWinStreak >= 2
        ? t('recap.stat.streak', { n: recap.longestWinStreak })
        : null;

    return {
      sportPillLabel: t(sportPillKey),
      formatLabel: recap ? t(`format.${recap.format}`) : '',
      vibeTitle: t(vibeKeys.titleKey),
      vibeSubtitle: t(vibeKeys.subKey),
      winRateLabel: t('recap.stat.win_rate'),
      matchesLabel: t('recap.stat.matches'),
      recordLabel: t('recap.stat.record'),
      pointsLabel: t('recap.stat.points'),
      americanoPtsLabel: t('recap.stat.americano_pts'),
      diffLabel: t('recap.stat.diff'),
      avgLabel: t('recap.stat.avg'),
      setsRecordLabel: t('recap.stat.sets_record'),
      setDiffLabel: t('recap.stat.set_diff'),
      gamesRecordLabel: t('recap.stat.games_record'),
      gameDiffLabel: t('recap.stat.game_diff'),
      bestDuoLabel: t('recap.stat.best_duo'),
      clutchLabel: t('recap.stat.clutch_win'),
      biggestWinLabel: t('recap.stat.biggest_win'),
      ofPlayersLabel: t('recap.stat.of_players', { n: total }),
      streakText: streak,
      officialCardLabel: t('recap.official_card'),
      matchColLabel: t('recap.col.match'),
      courtColLabel: t('recap.col.court'),
      scoreColLabel: t('recap.col.score'),
      resultColLabel: t('recap.col.result'),
      winWord: t('recap.word.win'),
      lossWord: t('recap.word.loss'),
      drawWord: t('recap.word.draw'),
      perGameLabel: t('recap.stat.per_game'),
      moreMatchesLabel: (n: number) => t('recap.more_matches', { n }),
    };
  });

  // Live preview render directly into <canvas> (zero blob: <img> URL -> strict CSP safe)
  $effect(() => {
    const canvas = previewCanvas;
    const currentRecap = recap;
    const currentOptions = shareOptions;
    const currentLabels = renderLabels;
    if (!open || !canvas || !currentRecap || currentRecap.gamesPlayed <= 0) return;

    let cancelled = false;
    void renderRecapToCanvas(
      canvas,
      currentRecap,
      currentOptions,
      currentLabels,
      () => cancelled,
    ).catch(() => {
      if (!cancelled) {
        // Ignore transient preview cancellation
      }
    });

    return () => {
      cancelled = true;
    };
  });

  async function handleDownload() {
    if (!recap || recap.gamesPlayed <= 0 || exporting) return;
    exporting = true;
    try {
      await downloadRecapImage(recap, shareOptions, renderLabels);
      app.toast(t('recap.toast.saved'), 'success');
    } catch {
      app.toast(t('recap.toast.error'), 'error');
    } finally {
      exporting = false;
    }
  }

  async function handleShare() {
    if (!recap || recap.gamesPlayed <= 0 || exporting) return;
    exporting = true;
    try {
      const outcome = await shareRecapImage(recap, shareOptions, renderLabels);
      if (outcome === 'downloaded') {
        app.toast(t('recap.toast.saved'), 'success');
      }
    } catch {
      app.toast(t('recap.toast.error'), 'error');
    } finally {
      exporting = false;
    }
  }
</script>

<Sheet {open} title={t('recap.title')} {onClose}>
  {#if !snapshot || eligiblePlayers.length === 0 || !recap || recap.gamesPlayed <= 0}
    <div class="py-10 text-center">
      <p class="text-sm text-muted-foreground">{t('recap.empty')}</p>
    </div>
  {:else}
    <div class="space-y-3.5">
      <!-- Player Switcher -->
      <div class="space-y-1">
        <span class="block text-xs font-semibold text-muted-foreground">{t('recap.player')}</span>
        <Select
          size="sm"
          ariaLabel={t('recap.player')}
          bind:value={selectedPlayerId}
          options={playerOptions}
        />
      </div>

      <!-- Live 9:16 Story / WA Status Preview Stage -->
      <div class="flex flex-col items-center">
        <div
          class={cn(
            'relative flex h-[38dvh] max-h-[340px] aspect-[9/16] items-center justify-center overflow-hidden rounded-xl border border-border shadow-md sm:max-h-[410px]',
            backgroundMode === 'overlay' ? 'recap-checkerboard' : 'bg-[#06080B]',
          )}
        >
          <canvas
            bind:this={previewCanvas}
            width={RECAP_CANVAS_WIDTH}
            height={RECAP_CANVAS_HEIGHT}
            data-testid="recap-preview-canvas"
            data-style={styleId}
            data-background={backgroundMode}
            data-sport={recap.sport}
            data-pill={renderLabels.sportPillLabel}
            class="h-full w-full object-contain"
          ></canvas>
        </div>
        {#if backgroundMode === 'overlay'}
          <p class="mt-2 text-center text-xs text-muted-foreground">
            {t('recap.overlay_hint')}
          </p>
        {/if}
      </div>

      <!-- Background Mode: Poster vs Transparent Overlay -->
      <SegmentedControl
        value={backgroundMode}
        options={[
          { value: 'poster', label: t('recap.bg_poster') },
          { value: 'overlay', label: t('recap.bg_overlay') },
        ]}
        onchange={(v) => (backgroundMode = v as RecapBackgroundMode)}
      />

      <!-- 4 Editorial Styles -->
      <div class="grid grid-cols-2 gap-2 sm:grid-cols-4" role="radiogroup" aria-label={t('recap.style_label')}>
        {#each RECAP_STYLES as st (st.id)}
          {@const active = styleId === st.id}
          <button
            type="button"
            role="radio"
            aria-checked={active}
            class={cn(
              'flex min-h-[44px] items-center gap-2.5 rounded-lg border px-3 py-2 text-left text-xs font-semibold transition-all',
              active
                ? 'border-primary bg-primary/8 text-foreground ring-2 ring-primary/30'
                : 'border-border bg-card text-muted-foreground hover:border-foreground/30 hover:text-foreground',
            )}
            onclick={() => (styleId = st.id)}
          >
            <span
              class="h-6 w-6 shrink-0 rounded-full border border-black/15 shadow-inner"
              style="background: {st.swatchBg}"
              aria-hidden="true"
            ></span>
            <span class="truncate">{t(st.labelKey)}</span>
          </button>
        {/each}
      </div>
    </div>
  {/if}

  {#snippet footer()}
    {#if recap && recap.gamesPlayed > 0}
      {#if supportsNativeShare}
        <div class="grid grid-cols-2 gap-2.5">
          <Button
            variant="outline"
            size="default"
            class="w-full"
            disabled={exporting}
            onclick={() => void handleDownload()}
          >
            <Download size={18} strokeWidth={1.75} />
            <span>{t('recap.action.save')}</span>
          </Button>
          <Button
            variant="default"
            size="default"
            class="w-full"
            disabled={exporting}
            onclick={() => void handleShare()}
          >
            <Share2 size={18} strokeWidth={1.75} />
            <span>{t('recap.action.share')}</span>
          </Button>
        </div>
      {:else}
        <Button
          variant="default"
          size="default"
          class="w-full"
          disabled={exporting}
          onclick={() => void handleDownload()}
        >
          <Download size={18} strokeWidth={1.75} />
          <span>{t('recap.action.save')}</span>
        </Button>
      {/if}
    {/if}
  {/snippet}
</Sheet>

<style>
  .recap-checkerboard {
    background-color: #ffffff;
    background-image: repeating-conic-gradient(#d8dee9 0% 25%, #f8fafc 0% 50%);
    background-size: 18px 18px;
  }
</style>
