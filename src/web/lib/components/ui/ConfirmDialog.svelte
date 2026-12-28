<script lang="ts">
  import Button from './Button.svelte';
  import { t } from '$lib/i18n/index.svelte';

  interface Props {
    open: boolean;
    title: string;
    description?: string;
    confirmLabel?: string;
    cancelLabel?: string;
    destructive?: boolean;
    busy?: boolean;
    onConfirm: () => void;
    onCancel: () => void;
  }

  let {
    open,
    title,
    description = '',
    confirmLabel = '',
    cancelLabel = '',
    destructive = false,
    busy = false,
    onConfirm,
    onCancel,
  }: Props = $props();

  function handleKeydown(e: KeyboardEvent) {
    if (open && e.key === 'Escape' && !busy) {
      e.preventDefault();
      onCancel();
    }
  }
</script>

<svelte:window onkeydown={handleKeydown} />

{#if open}
  <div class="fixed inset-0 z-[60] flex items-center justify-center p-4">
    <button
      type="button"
      aria-label={t('common.close')}
      class="fixed inset-0 bg-[#0F172A]/45"
      onclick={() => !busy && onCancel()}
    ></button>

    <div
      role="alertdialog"
      aria-modal="true"
      aria-label={title}
      class="relative z-10 w-full max-w-sm rounded-xl bg-card p-5 shadow-2xl"
    >
      <h2 class="text-lg font-semibold text-foreground">{title}</h2>
      {#if description}
        <p class="mt-2 text-sm leading-5 text-muted-foreground">{description}</p>
      {/if}
      <div class="mt-5 flex items-center justify-end gap-2">
        <Button variant="outline" size="sm" disabled={busy} onclick={onCancel}>
          {cancelLabel || t('common.cancel')}
        </Button>
        <Button
          variant={destructive ? 'destructive' : 'default'}
          size="sm"
          disabled={busy}
          onclick={onConfirm}
        >
          {confirmLabel || t('common.confirm')}
        </Button>
      </div>
    </div>
  </div>
{/if}
