<script lang="ts">
  import { tick } from 'svelte';
  import { fly } from 'svelte/transition';
  import { Check, ChevronDown } from 'lucide-svelte';
  import { cn } from '$lib/utils';

  export interface SelectOption {
    value: string;
    label: string;
    meta?: string;
  }

  interface Props {
    value?: string;
    options: SelectOption[];
    onchange?: (value: string) => void;
    placeholder?: string;
    id?: string;
    ariaLabel?: string;
    class?: string;
    disabled?: boolean;
    size?: 'default' | 'sm';
  }

  let {
    value = $bindable(''),
    options,
    onchange,
    placeholder = '',
    id,
    ariaLabel,
    class: className = '',
    disabled = false,
    size = 'default',
  }: Props = $props();

  const uid = Math.random().toString(36).slice(2, 9);
  const listboxId = `select-listbox-${uid}`;

  let open = $state(false);
  let activeIndex = $state(-1);
  let triggerEl = $state<HTMLButtonElement | null>(null);
  let listboxEl = $state<HTMLDivElement | null>(null);

  let placement = $state<'bottom' | 'top'>('bottom');
  let popoverStyle = $state('');

  const selectedIndex = $derived(options.findIndex((o) => o.value === value));
  const selectedOption = $derived(selectedIndex >= 0 ? options[selectedIndex] : null);

  function updatePosition() {
    if (!triggerEl || typeof window === 'undefined') return;
    const rect = triggerEl.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const gap = 6;
    const maxH = 256;
    const estimatedHeight = Math.min(maxH, options.length * 46 + 14);

    // Close if trigger scrolled completely out of viewport
    if (rect.bottom < 0 || rect.top > vh) {
      open = false;
      return;
    }

    const spaceBelow = vh - rect.bottom - gap - 8;
    const spaceAbove = rect.top - gap - 8;

    const width = Math.min(vw - 16, Math.max(rect.width, 180));
    const left = Math.max(8, Math.min(rect.left, vw - width - 8));

    if (spaceBelow < estimatedHeight && spaceAbove > spaceBelow) {
      placement = 'top';
      const bottom = vh - rect.top + gap;
      const maxHeight = Math.max(120, Math.min(maxH, spaceAbove));
      popoverStyle = `left:${left}px;bottom:${bottom}px;width:${width}px;max-height:${maxHeight}px;`;
    } else {
      placement = 'bottom';
      const top = rect.bottom + gap;
      const maxHeight = Math.max(120, Math.min(maxH, spaceBelow));
      popoverStyle = `left:${left}px;top:${top}px;width:${width}px;max-height:${maxHeight}px;`;
    }
  }

  async function openMenu() {
    if (disabled || options.length === 0) return;
    activeIndex = selectedIndex >= 0 ? selectedIndex : 0;
    updatePosition();
    open = true;
    await tick();
    scrollActiveIntoView();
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
      void openMenu();
    }
  }

  function selectOption(opt: SelectOption) {
    const changed = opt.value !== value;
    value = opt.value;
    closeMenu(true);
    if (changed) {
      onchange?.(opt.value);
    }
  }

  function scrollActiveIntoView() {
    if (!listboxEl || activeIndex < 0) return;
    const item = listboxEl.querySelector<HTMLElement>(`#${listboxId}-opt-${activeIndex}`);
    item?.scrollIntoView({ block: 'nearest' });
  }

  function handleTriggerKeydown(e: KeyboardEvent) {
    if (disabled) return;
    if (!open) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        void openMenu();
      }
      return;
    }

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      activeIndex = options.length > 0 ? (activeIndex + 1) % options.length : -1;
      scrollActiveIntoView();
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      activeIndex =
        options.length > 0 ? (activeIndex - 1 + options.length) % options.length : -1;
      scrollActiveIntoView();
    } else if (e.key === 'Home') {
      e.preventDefault();
      activeIndex = options.length > 0 ? 0 : -1;
      scrollActiveIntoView();
    } else if (e.key === 'End') {
      e.preventDefault();
      activeIndex = options.length > 0 ? options.length - 1 : -1;
      scrollActiveIntoView();
    } else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      if (activeIndex >= 0 && options[activeIndex]) {
        selectOption(options[activeIndex]);
      }
    } else if (e.key === 'Tab') {
      closeMenu(false);
    }
  }

  $effect(() => {
    if (!open || typeof window === 'undefined') return;

    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (target && (triggerEl?.contains(target) || listboxEl?.contains(target))) {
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
      if (target && listboxEl?.contains(target)) return;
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
  {id}
  {disabled}
  role="combobox"
  aria-expanded={open}
  aria-haspopup="listbox"
  aria-controls={listboxId}
  aria-activedescendant={open && activeIndex >= 0 ? `${listboxId}-opt-${activeIndex}` : undefined}
  aria-label={ariaLabel}
  class={cn(
    'flex w-full min-w-0 items-center justify-between gap-2 rounded-sm border border-input bg-card px-3 font-medium text-foreground transition-colors hover:border-primary/40 hover:bg-muted/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50',
    size === 'sm' ? 'h-11 text-sm' : 'h-12 text-base',
    open && 'border-primary ring-2 ring-ring/20',
    className,
  )}
  onclick={toggleMenu}
  onkeydown={handleTriggerKeydown}
>
  <span class={cn('min-w-0 flex-1 truncate text-left', !selectedOption && 'text-muted-foreground')}>
    {selectedOption ? selectedOption.label : placeholder}
  </span>
  <ChevronDown
    size={17}
    strokeWidth={1.75}
    class={cn(
      'shrink-0 text-muted-foreground transition-transform duration-150',
      open && 'rotate-180 text-primary',
    )}
  />
</button>

{#if open}
  <div
    bind:this={listboxEl}
    id={listboxId}
    role="listbox"
    aria-label={ariaLabel}
    style={popoverStyle}
    transition:fly={{ y: placement === 'top' ? 4 : -4, duration: 120 }}
    class="fixed z-[70] overflow-y-auto rounded-lg border border-border bg-card p-1.5 shadow-lg"
  >
    {#each options as opt, idx (opt.value)}
      {@const isSelected = opt.value === value}
      {@const isActive = idx === activeIndex}
      <button
        type="button"
        id="{listboxId}-opt-{idx}"
        role="option"
        aria-selected={isSelected}
        class={cn(
          'flex min-h-[44px] w-full items-center justify-between gap-2 rounded-md px-3 py-2.5 text-left text-sm transition-colors',
          isSelected
            ? 'bg-primary-soft font-semibold text-primary-ink'
            : isActive
              ? 'bg-muted text-foreground'
              : 'text-foreground hover:bg-muted',
        )}
        onmouseenter={() => (activeIndex = idx)}
        onclick={() => selectOption(opt)}
      >
        <span class="min-w-0 flex-1 truncate">{opt.label}</span>
        <span class="flex shrink-0 items-center gap-2">
          {#if opt.meta}
            <span
              class={cn(
                'text-xs tabular-nums',
                isSelected ? 'font-medium text-primary-ink/80' : 'text-muted-foreground',
              )}
            >
              {opt.meta}
            </span>
          {/if}
          {#if isSelected}
            <Check size={16} strokeWidth={2.25} class="text-primary" />
          {/if}
        </span>
      </button>
    {/each}
  </div>
{/if}
