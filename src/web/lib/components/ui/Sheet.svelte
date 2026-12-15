<script lang="ts">
  import { X } from 'lucide-svelte';
  import { cn } from '$lib/utils';
  import { t } from '$lib/i18n/index.svelte';
  import type { Snippet } from 'svelte';

  interface Props {
    open: boolean;
    title: string;
    onClose: () => void;
    class?: string;
    children?: Snippet;
    footer?: Snippet;
  }

  let { open, title, onClose, class: className = '', children, footer }: Props = $props();

  function handleKeydown(e: KeyboardEvent) {
    if (open && e.key === 'Escape') {
      e.preventDefault();
      onClose();
    }
  }
</script>

<svelte:window onkeydown={handleKeydown} />

{#if open}
  <div class="fixed inset-0 z-50 flex items-end justify-center sm:items-center">
    <button
      type="button"
      aria-label={t('common.close')}
      class="fixed inset-0 bg-[#0F172A]/45 transition-opacity"
      onclick={onClose}
    ></button>

    <div
      role="dialog"
      aria-modal="true"
      aria-label={title}
      class={cn(
        'relative z-10 flex max-h-[90dvh] w-full max-w-lg flex-col rounded-t-2xl bg-card shadow-2xl sm:rounded-xl',
        className,
      )}
    >
      <div class="mx-auto mt-2.5 h-1 w-10 rounded-full bg-border sm:hidden"></div>
      <div class="flex items-center justify-between gap-3 border-b border-border px-4 py-3">
        <h2 class="text-lg font-semibold text-foreground">{title}</h2>
        <button
          type="button"
          aria-label={t('common.close')}
          class="inline-flex h-11 w-11 items-center justify-center rounded-sm text-muted-foreground hover:bg-muted hover:text-foreground"
          onclick={onClose}
        >
          <X size={20} strokeWidth={1.75} />
        </button>
      </div>

      <div class="flex-1 overflow-y-auto px-4 py-4">
        {@render children?.()}
      </div>

      {#if footer}
        <div
          class="border-t border-border bg-card px-4 py-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))]"
        >
          {@render footer()}
        </div>
      {/if}
    </div>
  </div>
{/if}
