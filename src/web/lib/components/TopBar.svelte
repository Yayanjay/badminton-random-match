<script lang="ts">
  import { ArrowLeft, Lock } from 'lucide-svelte';
  import { app } from '$lib/stores/app.svelte';
  import { i18n, t } from '$lib/i18n/index.svelte';
  import { cn } from '$lib/utils';

  interface Props {
    title: string;
    showBack?: boolean;
    backFallback?: string;
  }

  let { title, showBack = false, backFallback = '/' }: Props = $props();
</script>

<header
  class={cn(
    'sticky top-0 z-30 h-14 transition-colors',
    app.isHost
      ? 'bg-primary text-primary-foreground'
      : 'border-b border-border bg-card text-foreground',
  )}
>
  <div class="mx-auto flex h-full max-w-2xl items-center justify-between gap-2 px-3 sm:px-5">
    <div class="flex min-w-0 items-center gap-1.5">
      {#if showBack}
        <button
          type="button"
          aria-label={t('common.back')}
          class={cn(
            'inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-sm transition-colors',
            app.isHost ? 'hover:bg-white/15' : 'hover:bg-muted',
          )}
          onclick={() => app.back(backFallback)}
        >
          <ArrowLeft size={20} strokeWidth={1.75} />
        </button>
      {/if}
      <h1 class="truncate text-lg font-semibold leading-6 tracking-tight">{title}</h1>
    </div>

    <div class="flex shrink-0 items-center gap-2">
      <!-- ID / EN locale toggle -->
      <div
        role="group"
        aria-label={t('lang.toggle')}
        class={cn(
          'inline-flex h-11 items-center rounded-sm p-1',
          app.isHost ? 'bg-white/15' : 'bg-muted',
        )}
      >
        <button
          type="button"
          aria-pressed={i18n.locale === 'id'}
          class={cn(
            'h-9 min-w-[38px] rounded-[4px] px-2 text-xs font-semibold transition-colors',
            i18n.locale === 'id'
              ? app.isHost
                ? 'bg-white text-primary'
                : 'bg-card text-foreground shadow-sm'
              : app.isHost
                ? 'text-white/80 hover:text-white'
                : 'text-muted-foreground hover:text-foreground',
          )}
          onclick={() => i18n.setLocale('id')}
        >
          ID
        </button>
        <button
          type="button"
          aria-pressed={i18n.locale === 'en'}
          class={cn(
            'h-9 min-w-[38px] rounded-[4px] px-2 text-xs font-semibold transition-colors',
            i18n.locale === 'en'
              ? app.isHost
                ? 'bg-white text-primary'
                : 'bg-card text-foreground shadow-sm'
              : app.isHost
                ? 'text-white/80 hover:text-white'
                : 'text-muted-foreground hover:text-foreground',
          )}
          onclick={() => i18n.setLocale('en')}
        >
          EN
        </button>
      </div>

      <!-- Lock / Host pill -->
      {#if app.isHost}
        <button
          type="button"
          class="inline-flex h-11 items-center gap-2 rounded-full bg-white/15 px-3.5 text-sm font-semibold text-white transition-colors hover:bg-white/25"
          onclick={() => (app.lockConfirmOpen = true)}
        >
          <span class="h-2.5 w-2.5 rounded-full bg-shuttle-volt" aria-hidden="true"></span>
          <span>{t('lock.host')}</span>
        </button>
      {:else}
        <button
          type="button"
          class="inline-flex h-11 items-center gap-1.5 rounded-full border border-border bg-card px-3.5 text-sm font-semibold text-foreground transition-colors hover:bg-muted"
          onclick={() => (app.pinModalOpen = true)}
        >
          <Lock size={15} strokeWidth={1.75} />
          <span>{t('lock.readonly')}</span>
        </button>
      {/if}
    </div>
  </div>
</header>
