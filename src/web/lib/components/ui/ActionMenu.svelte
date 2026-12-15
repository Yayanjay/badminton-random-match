<script lang="ts">
  import { tick } from 'svelte';
  import type { Component } from 'svelte';
  import { fly } from 'svelte/transition';
  import { MoreVertical } from 'lucide-svelte';
  import { cn } from '$lib/utils';

  export interface ActionMenuItem {
    id: string;
    label: string;
    icon?: Component<{ size?: number | string; strokeWidth?: number | string; class?: string }> | typeof MoreVertical;
    destructive?: boolean;
    dividerBefore?: boolean;
    disabled?: boolean;
    onclick: () => void;
  }

  interface Props {
    items: ActionMenuItem[];
    ariaLabel: string;
    variant?: 'outline' | 'ghost';
    class?: string;
    disabled?: boolean;
  }

  let {
    items,
    ariaLabel,
    variant = 'ghost',
    class: className = '',
    disabled = false,
  }: Props = $props();

  const uid = Math.random().toString(36).slice(2, 9);
  const menuId = `action-menu-${uid}`;

  let open = $state(false);
  let activeIndex = $state(-1);
  let triggerEl = $state<HTMLButtonElement | null>(null);
  let menuEl = $state<HTMLDivElement | null>(null);

  let placement = $state<'bottom' | 'top'>('bottom');
  let popoverStyle = $state('');

  function getEnabledIndices(): number[] {
    const indices: number[] = [];
    for (let i = 0; i < items.length; i++) {
      if (!items[i].disabled) indices.push(i);
    }
    return indices;
  }

  function updatePosition() {
    if (!triggerEl || typeof window === 'undefined') return;
    const rect = triggerEl.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const gap = 6;
    const bottomNavReserve = 76; // BottomNav h-16 (64px) + 12px breathing room

    if (rect.bottom < 0 || rect.top > vh) {
      open = false;
      return;
    }

    const dividerCount = items.filter((item) => item.dividerBefore).length;
    const estimatedHeight = menuEl?.offsetHeight || items.length * 46 + dividerCount * 9 + 14;
    const measuredWidth = menuEl?.offsetWidth || 208;
    const menuWidth = Math.min(vw - 16, Math.max(200, measuredWidth));

    const left = Math.max(8, Math.min(rect.right - menuWidth, vw - menuWidth - 8));
    const spaceBelow = vh - rect.bottom - gap - bottomNavReserve;
    const spaceAbove = rect.top - gap - 12;

    if (spaceBelow < estimatedHeight && spaceAbove > spaceBelow) {
      placement = 'top';
      const bottom = vh - rect.top + gap;
      const maxHeight = Math.max(120, spaceAbove);
      popoverStyle = `left:${left}px;bottom:${bottom}px;min-width:200px;max-width:${vw - 16}px;max-height:${maxHeight}px;`;
    } else {
      placement = 'bottom';
      const top = rect.bottom + gap;
      const maxHeight = Math.max(120, spaceBelow);
      popoverStyle = `left:${left}px;top:${top}px;min-width:200px;max-width:${vw - 16}px;max-height:${maxHeight}px;`;
    }
  }

  function focusItem(idx: number) {
    activeIndex = idx;
    if (!menuEl || idx < 0) return;
    const btn = menuEl.querySelector<HTMLButtonElement>(`#${menuId}-item-${idx}`);
    btn?.focus();
  }

  async function openMenu(focusTarget: 'first' | 'last' | 'none' = 'none') {
    if (disabled || items.length === 0) return;
    updatePosition();
    open = true;
    await tick();
    updatePosition();
    const enabled = getEnabledIndices();
    if (focusTarget === 'first' && enabled.length > 0) {
      focusItem(enabled[0]);
    } else if (focusTarget === 'last' && enabled.length > 0) {
      focusItem(enabled[enabled.length - 1]);
    } else {
      activeIndex = -1;
    }
  }

  function closeMenu(restoreFocus = false) {
    if (!open) return;
    open = false;
    activeIndex = -1;
    if (restoreFocus) {
      triggerEl?.focus();
    }
  }

  function toggleMenu() {
    if (open) {
      closeMenu(false);
    } else {
      void openMenu('none');
    }
  }

  function handleSelect(item: ActionMenuItem) {
    if (item.disabled) return;
    closeMenu(false);
    item.onclick();
  }

  function handleTriggerKeydown(e: KeyboardEvent) {
    if (disabled) return;
    if (!open) {
      if (e.key === 'ArrowDown' || e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        void openMenu('first');
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        void openMenu('last');
      }
    }
  }

  function handleMenuKeydown(e: KeyboardEvent) {
    const enabled = getEnabledIndices();
    if (enabled.length === 0) return;

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      const pos = enabled.indexOf(activeIndex);
      const next = pos === -1 ? enabled[0] : enabled[(pos + 1) % enabled.length];
      focusItem(next);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      const pos = enabled.indexOf(activeIndex);
      const prev =
        pos === -1 ? enabled[enabled.length - 1] : enabled[(pos - 1 + enabled.length) % enabled.length];
      focusItem(prev);
    } else if (e.key === 'Home') {
      e.preventDefault();
      focusItem(enabled[0]);
    } else if (e.key === 'End') {
      e.preventDefault();
      focusItem(enabled[enabled.length - 1]);
    } else if (e.key === 'Tab') {
      closeMenu(false);
    }
  }

  $effect(() => {
    if (!open || typeof window === 'undefined') return;

    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (target && (triggerEl?.contains(target) || menuEl?.contains(target))) {
        return;
      }
      closeMenu(false);
    };

    const onWindowKeydown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        closeMenu(true);
      }
    };

    const onScroll = (e: Event) => {
      const target = e.target as Node | null;
      if (target && menuEl?.contains(target)) return;
      updatePosition();
    };

    const onResize = () => {
      updatePosition();
    };

    document.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('keydown', onWindowKeydown, true);
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('resize', onResize);

    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('keydown', onWindowKeydown, true);
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('resize', onResize);
    };
  });
</script>

<button
  bind:this={triggerEl}
  type="button"
  {disabled}
  aria-label={ariaLabel}
  title={ariaLabel}
  aria-haspopup="menu"
  aria-expanded={open}
  aria-controls={open ? menuId : undefined}
  class={cn(
    'inline-flex shrink-0 items-center justify-center rounded-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50',
    variant === 'outline'
      ? 'h-12 w-12 border border-input bg-card text-foreground hover:border-primary/40 hover:bg-muted/30'
      : 'h-11 w-11 text-muted-foreground hover:bg-muted hover:text-foreground',
    open &&
      (variant === 'outline'
        ? 'border-primary text-primary ring-2 ring-ring/20'
        : 'bg-muted text-foreground'),
    className,
  )}
  onclick={toggleMenu}
  onkeydown={handleTriggerKeydown}
>
  <MoreVertical size={variant === 'outline' ? 18 : 17} strokeWidth={1.75} />
</button>

{#if open}
  <div
    bind:this={menuEl}
    id={menuId}
    role="menu"
    aria-label={ariaLabel}
    tabindex="-1"
    style={popoverStyle}
    transition:fly={{ y: placement === 'top' ? 4 : -4, duration: 120 }}
    onkeydown={handleMenuKeydown}
    class="fixed z-[70] overflow-y-auto rounded-lg border border-border bg-card p-1.5 shadow-lg"
  >
    {#each items as item, idx (item.id)}
      {#if item.dividerBefore}
        <div role="separator" class="my-1 h-px bg-border"></div>
      {/if}
      <button
        type="button"
        id="{menuId}-item-{idx}"
        role="menuitem"
        disabled={item.disabled}
        class={cn(
          'flex min-h-[44px] w-full items-center gap-2.5 rounded-md px-3 py-2 text-left text-sm font-medium transition-colors focus-visible:outline-none disabled:pointer-events-none disabled:opacity-50',
          item.destructive
            ? 'text-destructive hover:bg-danger-soft focus-visible:bg-danger-soft'
            : 'text-foreground hover:bg-muted focus-visible:bg-muted',
        )}
        onmouseenter={() => (activeIndex = idx)}
        onclick={() => handleSelect(item)}
      >
        {#if item.icon}
          {@const Icon = item.icon}
          <Icon
            size={16}
            strokeWidth={1.75}
            class={cn('shrink-0', item.destructive ? 'text-destructive' : 'text-muted-foreground')}
          />
        {/if}
        <span class="min-w-0 flex-1 truncate">{item.label}</span>
      </button>
    {/each}
  </div>
{/if}
