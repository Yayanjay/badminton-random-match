<script lang="ts">
  import { cn } from '$lib/utils';

  export interface SegmentOption {
    value: string;
    label: string;
  }

  interface Props {
    options: SegmentOption[];
    value: string;
    onchange: (val: string) => void;
    ariaLabel?: string;
    class?: string;
    compact?: boolean;
  }

  let {
    options,
    value,
    onchange,
    ariaLabel,
    class: className = '',
    compact = false,
  }: Props = $props();
</script>

<div
  role="tablist"
  aria-label={ariaLabel}
  class={cn(
    'inline-flex w-full items-center gap-1 rounded-md bg-muted p-1',
    compact ? 'w-auto' : '',
    className,
  )}
>
  {#each options as opt (opt.value)}
    {@const active = opt.value === value}
    <button
      type="button"
      role="tab"
      aria-selected={active}
      class={cn(
        'flex-1 rounded-sm px-3 text-sm font-semibold transition-colors whitespace-nowrap',
        compact ? 'min-h-[36px] min-w-[44px] flex-none px-2.5 text-xs' : 'min-h-[44px]',
        active
          ? 'bg-card text-foreground shadow-sm'
          : 'text-muted-foreground hover:text-foreground',
      )}
      onclick={() => onchange(opt.value)}
    >
      {opt.label}
    </button>
  {/each}
</div>
