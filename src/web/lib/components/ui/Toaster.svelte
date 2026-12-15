<script lang="ts">
  import { app } from '$lib/stores/app.svelte';
  import { cn } from '$lib/utils';
</script>

{#if app.toasts.length > 0}
  <div
    aria-live="polite"
    class="pointer-events-none fixed inset-x-0 bottom-20 z-[70] flex flex-col items-center gap-2 px-4"
  >
    {#each app.toasts as item (item.id)}
      <div
        class={cn(
          'pointer-events-auto max-w-sm rounded-md border px-4 py-2.5 text-sm font-medium shadow-lg',
          item.variant === 'error'
            ? 'border-danger-border bg-danger-soft text-danger-foreground'
            : item.variant === 'success'
              ? 'border-success-border bg-success-soft text-success-foreground'
              : 'border-border bg-foreground text-background',
        )}
      >
        {item.message}
      </div>
    {/each}
  </div>
{/if}
