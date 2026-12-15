<script lang="ts">
  import { ChevronRight, Database, Globe, Info, Lock, Receipt } from 'lucide-svelte';
  import { i18n, t } from '$lib/i18n/index.svelte';
  import { app } from '$lib/stores/app.svelte';
  import Card from '$lib/components/ui/Card.svelte';
  import SegmentedControl from '$lib/components/ui/SegmentedControl.svelte';

  const activeSessionId = $derived(app.activeSnapshot?.session.id ?? null);
</script>

<div class="space-y-4">
  <Card class="divide-y divide-border overflow-hidden">
    <!-- Language -->
    <div class="flex min-h-16 items-center justify-between gap-3 px-4 py-3">
      <div class="flex items-center gap-3">
        <Globe size={20} class="text-muted-foreground" />
        <span class="text-base font-medium text-foreground">{t('lang.toggle')}</span>
      </div>
      <SegmentedControl
        compact
        value={i18n.locale}
        options={[
          { value: 'id', label: 'ID' },
          { value: 'en', label: 'EN' },
        ]}
        onchange={(v) => i18n.setLocale(v as 'id' | 'en')}
      />
    </div>

    <!-- Cost splitter -->
    <button
      type="button"
      disabled={!activeSessionId}
      class="flex min-h-16 w-full items-center justify-between gap-3 px-4 py-3 text-left transition-colors hover:bg-muted/40 disabled:opacity-50"
      onclick={() => {
        if (activeSessionId) app.navigate(`/cost/${encodeURIComponent(activeSessionId)}`);
      }}
    >
      <div class="flex items-center gap-3">
        <Receipt size={20} class="text-muted-foreground" />
        <div>
          <p class="text-base font-medium text-foreground">{t('more.cost_active')}</p>
          {#if !activeSessionId}
            <p class="text-xs text-muted-foreground">{t('more.no_active_session')}</p>
          {/if}
        </div>
      </div>
      <ChevronRight size={18} class="text-muted-foreground" />
    </button>

    <!-- Backup & restore -->
    <button
      type="button"
      class="flex min-h-16 w-full items-center justify-between gap-3 px-4 py-3 text-left transition-colors hover:bg-muted/40"
      onclick={() => app.navigate('/backup')}
    >
      <div class="flex items-center gap-3">
        <Database size={20} class="text-muted-foreground" />
        <span class="text-base font-medium text-foreground">{t('more.backup')}</span>
      </div>
      <div class="flex items-center gap-2 text-muted-foreground">
        {#if !app.isHost}
          <Lock size={15} />
        {/if}
        <ChevronRight size={18} />
      </div>
    </button>

    <!-- About & license -->
    <button
      type="button"
      class="flex min-h-16 w-full items-center justify-between gap-3 px-4 py-3 text-left transition-colors hover:bg-muted/40"
      onclick={() => app.navigate('/about')}
    >
      <div class="flex items-center gap-3">
        <Info size={20} class="text-muted-foreground" />
        <span class="text-base font-medium text-foreground">{t('more.about')}</span>
      </div>
      <ChevronRight size={18} class="text-muted-foreground" />
    </button>
  </Card>
</div>
