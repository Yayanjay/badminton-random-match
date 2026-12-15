<script lang="ts">
  import { cn } from '$lib/utils';

  interface Props {
    checked: boolean;
    disabled?: boolean;
    label?: string;
    ariaLabel?: string;
    onchange: (next: boolean) => void;
  }

  let { checked, disabled = false, label = '', ariaLabel = '', onchange }: Props = $props();
</script>

<button
  type="button"
  role="switch"
  aria-checked={checked}
  aria-label={ariaLabel || label}
  {disabled}
  class={cn(
    'inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-sm disabled:opacity-50',
  )}
  onclick={() => !disabled && onchange(!checked)}
>
  <span
    class={cn(
      'relative inline-flex h-7 w-12 shrink-0 items-center rounded-full border transition-colors',
      checked ? 'border-primary bg-primary' : 'border-input bg-muted',
    )}
  >
    <span
      class={cn(
        'inline-block h-5 w-5 rounded-full bg-white shadow-sm transition-transform',
        checked ? 'translate-x-6' : 'translate-x-1',
      )}
    ></span>
  </span>
</button>
