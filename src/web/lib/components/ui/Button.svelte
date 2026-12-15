<script lang="ts">
  import { cn } from '$lib/utils';
  import type { Snippet } from 'svelte';
  import type { HTMLButtonAttributes } from 'svelte/elements';

  interface Props extends HTMLButtonAttributes {
    variant?: 'default' | 'outline' | 'secondary' | 'destructive' | 'ghost';
    size?: 'default' | 'sm' | 'icon';
    class?: string;
    children?: Snippet;
  }

  let {
    variant = 'default',
    size = 'default',
    class: className = '',
    type = 'button',
    children,
    ...rest
  }: Props = $props();

  const variantClasses: Record<NonNullable<Props['variant']>, string> = {
    default: 'bg-primary text-primary-foreground hover:bg-primary/90 active:scale-[0.99]',
    outline: 'border border-border bg-card text-foreground hover:bg-muted/70 active:scale-[0.99]',
    secondary: 'bg-secondary text-secondary-foreground hover:bg-secondary/80 active:scale-[0.99]',
    destructive:
      'bg-destructive text-destructive-foreground hover:bg-destructive/90 active:scale-[0.99]',
    ghost: 'bg-transparent text-foreground hover:bg-muted active:scale-[0.99]',
  };

  const sizeClasses: Record<NonNullable<Props['size']>, string> = {
    default: 'h-12 px-4 text-sm font-semibold rounded-sm',
    sm: 'min-h-[44px] px-3.5 text-sm font-medium rounded-sm',
    icon: 'h-11 w-11 rounded-sm p-0',
  };
</script>

<button
  {type}
  class={cn(
    'inline-flex items-center justify-center gap-2 whitespace-nowrap transition-colors disabled:pointer-events-none disabled:opacity-50',
    variantClasses[variant],
    sizeClasses[size],
    className,
  )}
  {...rest}
>
  {@render children?.()}
</button>
