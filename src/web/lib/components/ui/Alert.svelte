<script lang="ts">
  import { cn } from '$lib/utils';
  import type { Snippet } from 'svelte';

  interface Props {
    variant?: 'default' | 'warning' | 'destructive' | 'success';
    class?: string;
    children?: Snippet;
  }

  let { variant = 'default', class: className = '', children }: Props = $props();

  const variants: Record<NonNullable<Props['variant']>, string> = {
    default: 'border-border bg-card text-foreground',
    warning: 'border-warning-border bg-warning-soft text-warning-foreground',
    destructive: 'border-danger-border bg-danger-soft text-danger-foreground',
    success: 'border-success-border bg-success-soft text-success-foreground',
  };
</script>

<div
  role="status"
  class={cn('flex items-start gap-2.5 rounded-md border p-3.5 text-sm leading-5', variants[variant], className)}
>
  {@render children?.()}
</div>
