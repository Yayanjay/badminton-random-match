<script lang="ts">
  import { cn } from '$lib/utils';
  import type { Snippet } from 'svelte';

  interface Props {
    variant?: 'default' | 'secondary' | 'success' | 'warning' | 'destructive';
    class?: string;
    children?: Snippet;
  }

  let { variant = 'secondary', class: className = '', children }: Props = $props();

  const variants: Record<NonNullable<Props['variant']>, string> = {
    default: 'border-primary-border bg-primary-soft text-primary-ink',
    secondary: 'border-border bg-muted text-muted-foreground',
    success: 'border-success-border bg-success-soft text-success-foreground',
    warning: 'border-warning-border bg-warning-soft text-warning-foreground',
    destructive: 'border-danger-border bg-danger-soft text-danger-foreground',
  };
</script>

<span
  class={cn(
    'inline-flex h-7 items-center gap-1 rounded-full border px-2.5 text-xs font-semibold leading-none whitespace-nowrap',
    variants[variant],
    className,
  )}
>
  {@render children?.()}
</span>
