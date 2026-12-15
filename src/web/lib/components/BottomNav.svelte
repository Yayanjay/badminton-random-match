<script lang="ts">
  import { Clock, LayoutGrid, MoreHorizontal, Trophy, Users } from 'lucide-svelte';
  import { app, type TopTab } from '$lib/stores/app.svelte';
  import { t } from '$lib/i18n/index.svelte';
  import { cn } from '$lib/utils';

  const tabs: { id: TopTab; path: string; labelKey: string }[] = [
    { id: 'live', path: '/', labelKey: 'nav.live' },
    { id: 'ranking', path: '/ranking', labelKey: 'nav.ranking' },
    { id: 'players', path: '/players', labelKey: 'nav.players' },
    { id: 'history', path: '/history', labelKey: 'nav.history' },
    { id: 'more', path: '/more', labelKey: 'nav.more' },
  ];
</script>

{#if app.isTopLevelRoute}
  <nav
    aria-label="Primary"
    class="fixed inset-x-0 bottom-0 z-30 border-t border-border bg-card/95 backdrop-blur pb-[env(safe-area-inset-bottom)]"
  >
    <div class="mx-auto grid h-16 max-w-2xl grid-cols-5">
      {#each tabs as tab (tab.id)}
        {@const active = app.activeTab === tab.id}
        <button
          type="button"
          aria-current={active ? 'page' : undefined}
          class={cn(
            'relative flex flex-col items-center justify-center gap-1 text-xs transition-colors',
            active
              ? 'border-t-2 border-primary font-semibold text-primary'
              : 'border-t-2 border-transparent font-medium text-muted-foreground hover:text-foreground',
          )}
          onclick={() => app.navigate(tab.path)}
        >
          {#if tab.id === 'live'}
            <LayoutGrid size={20} strokeWidth={active ? 2.25 : 1.75} />
          {:else if tab.id === 'ranking'}
            <Trophy size={20} strokeWidth={active ? 2.25 : 1.75} />
          {:else if tab.id === 'players'}
            <Users size={20} strokeWidth={active ? 2.25 : 1.75} />
          {:else if tab.id === 'history'}
            <Clock size={20} strokeWidth={active ? 2.25 : 1.75} />
          {:else}
            <MoreHorizontal size={20} strokeWidth={active ? 2.25 : 1.75} />
          {/if}
          <span>{t(tab.labelKey)}</span>
        </button>
      {/each}
    </div>
  </nav>
{/if}
