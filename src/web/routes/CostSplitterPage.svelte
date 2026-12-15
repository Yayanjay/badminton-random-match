<script lang="ts">
  import { Check, CheckCheck, Circle, Copy, Minus, Plus } from 'lucide-svelte';
  import { api } from '$lib/api/client';
  import { i18n, t } from '$lib/i18n/index.svelte';
  import { app } from '$lib/stores/app.svelte';
  import { cn, formatCurrency } from '$lib/utils';
  import type {
    ExpenseParticipantDto,
    SessionExpenseResponse,
    ShuttlecockMode,
  } from '$shared/types';
  import Badge from '$lib/components/ui/Badge.svelte';
  import Button from '$lib/components/ui/Button.svelte';
  import Card from '$lib/components/ui/Card.svelte';
  import Input from '$lib/components/ui/Input.svelte';
  import SegmentedControl from '$lib/components/ui/SegmentedControl.svelte';
  import Sheet from '$lib/components/ui/Sheet.svelte';
  import Switch from '$lib/components/ui/Switch.svelte';

  interface Props {
    sessionId: string;
  }

  let { sessionId }: Props = $props();

  let data = $state<SessionExpenseResponse | null>(null);
  let sessionTitle = $state('');
  let loading = $state(true);
  let busy = $state(false);

  // Editable expense form fields (Host)
  let currency = $state('IDR');
  let courtFee = $state(0);
  let shuttlecockMode = $state<ShuttlecockMode>('unit');
  let shuttlecockQty = $state(0);
  let shuttlecockUnitPrice = $state(0);
  let extraFee = $state(0);
  let notes = $state('');

  // Clipboard fallback sheet
  let fallbackCopyText = $state<string | null>(null);

  $effect(() => {
    void loadExpense(sessionId);
  });

  async function loadExpense(id: string) {
    loading = true;
    try {
      const [expRes, sessRes] = await Promise.all([
        api.getSessionExpense(id),
        api.getSession(id).catch(() => null),
      ]);
      applyExpenseResponse(expRes);
      sessionTitle = sessRes?.data?.session.title ?? '';
    } catch (err) {
      app.handleError(err);
    } finally {
      loading = false;
    }
  }

  function applyExpenseResponse(res: SessionExpenseResponse) {
    data = res;
    if (res.expense) {
      currency = res.expense.currency;
      courtFee = res.expense.courtFee;
      shuttlecockMode = res.expense.shuttlecockMode;
      shuttlecockQty = res.expense.shuttlecockQty;
      shuttlecockUnitPrice = res.expense.shuttlecockUnitPrice;
      extraFee = res.expense.extraFee;
      notes = res.expense.notes;
    } else {
      currency = res.summary.currency || 'IDR';
    }
  }

  async function saveCosts() {
    if (!app.isHost || busy) return;
    busy = true;
    try {
      const res = await api.upsertSessionExpense(sessionId, {
        currency,
        courtFee: Math.max(0, Math.round(Number(courtFee) || 0)),
        shuttlecockMode,
        shuttlecockQty: Math.max(0, Math.round(Number(shuttlecockQty) || 0)),
        shuttlecockUnitPrice: Math.max(0, Math.round(Number(shuttlecockUnitPrice) || 0)),
        extraFee: Math.max(0, Math.round(Number(extraFee) || 0)),
        notes: notes.slice(0, 200),
      });
      applyExpenseResponse(res);
      app.toast(t('common.saved'), 'success');
    } catch (err) {
      app.handleError(err);
    } finally {
      busy = false;
    }
  }

  async function ensureExpenseExists(): Promise<boolean> {
    if (data?.exists) return true;
    try {
      const res = await api.upsertSessionExpense(sessionId, {
        currency,
        courtFee: Math.max(0, Math.round(Number(courtFee) || 0)),
        shuttlecockMode,
        shuttlecockQty: Math.max(0, Math.round(Number(shuttlecockQty) || 0)),
        shuttlecockUnitPrice: Math.max(0, Math.round(Number(shuttlecockUnitPrice) || 0)),
        extraFee: Math.max(0, Math.round(Number(extraFee) || 0)),
        notes: notes.slice(0, 200),
      });
      applyExpenseResponse(res);
      return true;
    } catch (err) {
      app.handleError(err);
      return false;
    }
  }

  async function toggleParticipant(
    p: ExpenseParticipantDto,
    patch: { isExempt?: boolean; isPaid?: boolean },
  ) {
    if (!app.isHost || busy) return;
    busy = true;
    try {
      const ok = await ensureExpenseExists();
      if (!ok) return;
      const res = await api.updateExpenseParticipant(sessionId, p.sessionPlayerId, patch);
      applyExpenseResponse(res);
    } catch (err) {
      app.handleError(err);
    } finally {
      busy = false;
    }
  }

  async function markAllPaid() {
    if (!app.isHost || !data || busy) return;
    const unpaid = data.participants.filter((p) => !p.isExempt && !p.isPaid);
    if (unpaid.length === 0) return;
    busy = true;
    try {
      const ok = await ensureExpenseExists();
      if (!ok) return;
      let latest = data;
      for (const p of unpaid) {
        latest = await api.updateExpenseParticipant(sessionId, p.sessionPlayerId, { isPaid: true });
      }
      applyExpenseResponse(latest);
      app.toast(t('common.saved'), 'success');
    } catch (err) {
      app.handleError(err);
    } finally {
      busy = false;
    }
  }

  function buildSummaryText(): string {
    if (!data) return '';
    const cur = data.summary.currency || currency;
    const loc = i18n.locale;
    const lines = [
      `${sessionTitle || t('cost.title')} — ${t('cost.title')}`,
      `${t('cost.total')}: ${formatCurrency(data.summary.totalCost, cur, loc)}`,
      `${t('cost.paying', { n: data.summary.payingCount })} · ${t('cost.each', {
        amount: formatCurrency(data.summary.perPlayerShare, cur, loc),
      })}`,
      `${t('cost.collected', {
        amount: formatCurrency(data.summary.collectedAmount, cur, loc),
      })} · ${t('cost.remaining', {
        amount: formatCurrency(data.summary.remainingAmount, cur, loc),
      })}`,
      '',
      ...data.participants.map((p) => {
        if (p.isExempt) return `- ${p.displayName}: ${t('cost.exempt')}`;
        const status = p.isPaid ? t('cost.paid') : t('cost.unpaid');
        return `- ${p.displayName}: ${formatCurrency(p.shareAmount, cur, loc)} (${status})`;
      }),
    ];
    if (notes.trim()) {
      lines.push('', `${t('cost.notes')}: ${notes.trim()}`);
    }
    return lines.join('\n');
  }

  async function copySummary() {
    const text = buildSummaryText();
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      app.toast(t('common.copied'), 'success');
    } catch {
      fallbackCopyText = text;
    }
  }
</script>

<div class="space-y-5 pb-6">
  {#if loading}
    <div class="h-32 animate-pulse rounded-lg bg-muted"></div>
    <div class="h-56 animate-pulse rounded-lg bg-muted"></div>
  {:else if data}
    {@const cur = data.summary.currency || currency}

    <!-- Sticky Summary Card -->
    <Card class="p-4">
      <p class="text-sm font-medium text-muted-foreground">{t('cost.total')}</p>
      <p class="mt-1 text-[34px] font-extrabold leading-none tracking-tight text-foreground tabular-nums">
        {formatCurrency(data.summary.totalCost, cur, i18n.locale)}
      </p>
      <p class="mt-2 text-sm font-semibold text-primary">
        {t('cost.paying', { n: data.summary.payingCount })} ·
        {t('cost.each', { amount: formatCurrency(data.summary.perPlayerShare, cur, i18n.locale) })}
      </p>
      <p class="mt-1 text-xs text-muted-foreground">
        {t('cost.collected', {
          amount: formatCurrency(data.summary.collectedAmount, cur, i18n.locale),
        })}
        ·
        {t('cost.remaining', {
          amount: formatCurrency(data.summary.remainingAmount, cur, i18n.locale),
        })}
      </p>
      {#if data.summary.roundingUnit > 1}
        <p class="mt-1 text-xs text-muted-foreground">
          {t('cost.round_note', {
            unit: formatCurrency(data.summary.roundingUnit, cur, i18n.locale),
          })}
        </p>
      {/if}
    </Card>

    <!-- Breakdown Card -->
    <div class="space-y-2">
      <h2 class="text-base font-semibold text-foreground">{t('cost.breakdown')}</h2>
      <Card class="space-y-4 p-4">
        {#if app.isHost}
          <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div class="space-y-1">
              <label for="cost-currency" class="text-xs font-medium text-muted-foreground">
                {t('cost.currency')}
              </label>
              <select
                id="cost-currency"
                bind:value={currency}
                class="h-12 w-full rounded-sm border border-input bg-card px-3 text-base text-foreground"
              >
                <option value="IDR">IDR</option>
                <option value="USD">USD</option>
                <option value="SGD">SGD</option>
                <option value="MYR">MYR</option>
                <option value="EUR">EUR</option>
              </select>
            </div>
            <div class="space-y-1">
              <label for="cost-court" class="text-xs font-medium text-muted-foreground">
                {t('cost.court_fee')}
              </label>
              <Input id="cost-court" type="number" inputmode="numeric" min={0} bind:value={courtFee} />
            </div>
          </div>

          <div class="space-y-2">
            <span class="text-xs font-medium text-muted-foreground">{t('cost.shuttle')}</span>
            <SegmentedControl
              value={shuttlecockMode}
              options={[
                { value: 'unit', label: t('cost.by_piece') },
                { value: 'tube', label: t('cost.by_tube') },
              ]}
              onchange={(v) => (shuttlecockMode = v as ShuttlecockMode)}
            />
          </div>

          <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div class="space-y-1">
              <span class="text-xs font-medium text-muted-foreground">
                {shuttlecockMode === 'tube' ? t('cost.qty_tube') : t('cost.qty_piece')}
              </span>
              <div class="flex items-center gap-2">
                <button
                  type="button"
                  class="flex h-12 w-12 items-center justify-center rounded-sm border border-border bg-card hover:bg-muted"
                  onclick={() => (shuttlecockQty = Math.max(0, Number(shuttlecockQty) - 1))}
                >
                  <Minus size={18} />
                </button>
                <Input
                  type="number"
                  inputmode="numeric"
                  min={0}
                  bind:value={shuttlecockQty}
                  class="text-center font-semibold"
                />
                <button
                  type="button"
                  class="flex h-12 w-12 items-center justify-center rounded-sm border border-border bg-card hover:bg-muted"
                  onclick={() => (shuttlecockQty = Number(shuttlecockQty) + 1)}
                >
                  <Plus size={18} />
                </button>
              </div>
            </div>
            <div class="space-y-1">
              <label for="cost-unit" class="text-xs font-medium text-muted-foreground">
                {shuttlecockMode === 'tube' ? t('cost.price_tube') : t('cost.price_piece')}
              </label>
              <Input
                id="cost-unit"
                type="number"
                inputmode="numeric"
                min={0}
                bind:value={shuttlecockUnitPrice}
              />
            </div>
          </div>

          <div class="space-y-1">
            <label for="cost-extra" class="text-xs font-medium text-muted-foreground">
              {t('cost.extras')}
            </label>
            <Input id="cost-extra" type="number" inputmode="numeric" min={0} bind:value={extraFee} />
          </div>

          <div class="space-y-1">
            <label for="cost-notes" class="text-xs font-medium text-muted-foreground">
              {t('cost.notes')} ({t('common.optional')})
            </label>
            <Input id="cost-notes" maxlength={200} bind:value={notes} />
          </div>

          <Button class="w-full" disabled={busy} onclick={() => void saveCosts()}>
            {t('common.save')}
          </Button>
        {:else}
          <div class="divide-y divide-border text-sm">
            <div class="flex justify-between py-2">
              <span class="text-muted-foreground">{t('cost.court_fee')}</span>
              <span class="font-semibold tabular-nums">
                {formatCurrency(data.summary.courtFee, cur, i18n.locale)}
              </span>
            </div>
            <div class="flex justify-between py-2">
              <span class="text-muted-foreground">{t('cost.shuttle')}</span>
              <span class="font-semibold tabular-nums">
                {formatCurrency(data.summary.shuttlecockCost, cur, i18n.locale)}
              </span>
            </div>
            <div class="flex justify-between py-2">
              <span class="text-muted-foreground">{t('cost.extras')}</span>
              <span class="font-semibold tabular-nums">
                {formatCurrency(data.summary.extraFee, cur, i18n.locale)}
              </span>
            </div>
            {#if notes}
              <p class="pt-2 text-xs text-muted-foreground">{notes}</p>
            {/if}
          </div>
        {/if}
      </Card>
    </div>

    <!-- Participants Payment List -->
    <div class="space-y-2">
      <div class="flex items-center justify-between">
        <h2 class="text-base font-semibold text-foreground">{t('cost.payments')}</h2>
        {#if app.isHost}
          <Button variant="ghost" size="sm" disabled={busy} onclick={() => void markAllPaid()}>
            <CheckCheck size={16} />
            <span>{t('cost.mark_all_paid')}</span>
          </Button>
        {/if}
      </div>

      <Card class="divide-y divide-border overflow-hidden">
        {#each data.participants as p (p.sessionPlayerId)}
          <div class="flex min-h-16 items-center justify-between gap-2 px-4 py-2.5">
            <div class="min-w-0 flex-1">
              <p class="truncate text-base font-semibold text-foreground">{p.displayName}</p>
              <p class="text-xs font-medium text-muted-foreground tabular-nums">
                {p.isExempt
                  ? t('cost.exempt')
                  : formatCurrency(p.shareAmount, cur, i18n.locale)}
              </p>
            </div>

            <div class="flex shrink-0 items-center gap-2">
              {#if app.isHost}
                <div class="flex items-center gap-1">
                  <span class="text-xs text-muted-foreground">{t('cost.exempt')}</span>
                  <Switch
                    checked={p.isExempt}
                    disabled={busy}
                    ariaLabel={`${t('cost.exempt')} ${p.displayName}`}
                    onchange={(v) => void toggleParticipant(p, { isExempt: v })}
                  />
                </div>
              {/if}

              {#if p.isExempt}
                <Badge variant="secondary">{t('cost.exempt')}</Badge>
              {:else if app.isHost}
                <button
                  type="button"
                  disabled={busy}
                  class={cn(
                    'inline-flex min-h-[44px] items-center gap-1.5 rounded-full border px-3 text-xs font-semibold transition-colors',
                    p.isPaid
                      ? 'border-success-border bg-success-soft text-success-foreground'
                      : 'border-danger-border bg-danger-soft text-danger-foreground',
                  )}
                  onclick={() => void toggleParticipant(p, { isPaid: !p.isPaid })}
                >
                  {#if p.isPaid}
                    <Check size={13} />
                    <span>{t('cost.paid')}</span>
                  {:else}
                    <Circle size={12} />
                    <span>{t('cost.unpaid')}</span>
                  {/if}
                </button>
              {:else}
                <Badge variant={p.isPaid ? 'success' : 'destructive'}>
                  {#if p.isPaid}
                    <Check size={12} />
                    <span>{t('cost.paid')}</span>
                  {:else}
                    <Circle size={11} />
                    <span>{t('cost.unpaid')}</span>
                  {/if}
                </Badge>
              {/if}
            </div>
          </div>
        {/each}
      </Card>
    </div>

    <Button class="w-full" onclick={() => void copySummary()}>
      <Copy size={17} />
      <span>{t('cost.copy')}</span>
    </Button>
  {/if}
</div>

<Sheet
  open={fallbackCopyText !== null}
  title={t('cost.copy')}
  onClose={() => (fallbackCopyText = null)}
>
  <div class="space-y-3">
    <p class="text-sm text-muted-foreground">{t('cost.copy_fallback')}</p>
    <textarea
      readonly
      rows={10}
      value={fallbackCopyText ?? ''}
      class="w-full rounded-sm border border-input bg-background p-3 font-mono text-xs text-foreground"
    ></textarea>
  </div>
</Sheet>
