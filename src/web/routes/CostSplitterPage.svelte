<script lang="ts">
  import { untrack } from 'svelte';
  import {
    Check,
    CheckCheck,
    Circle,
    Copy,
    Landmark,
    Minus,
    Pencil,
    Plus,
    Trash2,
    Wallet,
  } from 'lucide-svelte';
  import { api } from '$lib/api/client';
  import { i18n, t } from '$lib/i18n/index.svelte';
  import { app } from '$lib/stores/app.svelte';
  import { cn, formatCurrency } from '$lib/utils';
  import type {
    ExpenseParticipantDto,
    PaymentAccountDto,
    PaymentAccountType,
    SessionExpenseResponse,
    SessionPaymentAccountsResponse,
    ShuttlecockMode,
    Sport,
  } from '$shared/types';
  import ActionMenu from '$lib/components/ui/ActionMenu.svelte';
  import Badge from '$lib/components/ui/Badge.svelte';
  import Button from '$lib/components/ui/Button.svelte';
  import Card from '$lib/components/ui/Card.svelte';
  import Input from '$lib/components/ui/Input.svelte';
  import SegmentedControl from '$lib/components/ui/SegmentedControl.svelte';
  import Select from '$lib/components/ui/Select.svelte';
  import Sheet from '$lib/components/ui/Sheet.svelte';
  import Switch from '$lib/components/ui/Switch.svelte';

  interface Props {
    sessionId: string;
  }

  let { sessionId }: Props = $props();

  let data = $state<SessionExpenseResponse | null>(null);
  let sessionTitle = $state('');
  let sessionSport = $state<Sport>('badminton');
  let loading = $state(true);
  let busy = $state(false);

  // Editable expense form fields (Host)
  const currencyOptions = [
    { value: 'IDR', label: 'IDR' },
    { value: 'USD', label: 'USD' },
    { value: 'SGD', label: 'SGD' },
    { value: 'MYR', label: 'MYR' },
    { value: 'EUR', label: 'EUR' },
  ];
  let currency = $state('IDR');
  let courtFee = $state(0);
  let shuttlecockMode = $state<ShuttlecockMode>('unit');
  let shuttlecockQty = $state(0);
  let shuttlecockUnitPrice = $state(0);
  let extraFee = $state(0);
  let notes = $state('');

  const isPadel = $derived(sessionSport === 'padel');
  const consumableLabel = $derived(isPadel ? t('cost.padel.balls') : t('cost.shuttle'));
  const consumablePieceLabel = $derived(isPadel ? t('cost.padel.by_piece') : t('cost.by_piece'));
  const consumablePackLabel = $derived(isPadel ? t('cost.padel.by_can') : t('cost.by_tube'));
  const consumableQtyLabel = $derived(
    shuttlecockMode === 'tube'
      ? isPadel
        ? t('cost.padel.qty_can')
        : t('cost.qty_tube')
      : isPadel
        ? t('cost.padel.qty_piece')
        : t('cost.qty_piece'),
  );
  const consumablePriceLabel = $derived(
    shuttlecockMode === 'tube'
      ? isPadel
        ? t('cost.padel.price_can')
        : t('cost.price_tube')
      : isPadel
        ? t('cost.padel.price_piece')
        : t('cost.price_piece'),
  );
  const extrasLabel = $derived(isPadel ? t('cost.padel.extras') : t('cost.extras'));

  // Clipboard fallback sheet
  let fallbackCopyText = $state<string | null>(null);

  // Host-only transfer accounts constants & state
  const MAX_PAYMENT_ACCOUNTS = 20;
  const BANK_PRESETS = ['BCA', 'Mandiri', 'BNI', 'BRI', 'SeaBank', 'Jago'] as const;
  const EWALLET_PRESETS = ['GoPay', 'OVO', 'DANA', 'ShopeePay', 'LinkAja'] as const;
  const CONTROL_CHAR_RE = /[\x00-\x1F\x7F]/;
  const ACCOUNT_NUMBER_RE = /^[A-Za-z0-9\s\-+().]+$/;

  let allAccounts = $state<PaymentAccountDto[]>([]);
  let selectedAccountIds = $state<string[]>([]);
  let selectedAccounts = $state<PaymentAccountDto[]>([]);
  let usesDefaultFallback = $state(false);
  let paymentLoading = $state(false);
  let paymentBusy = $state(false);
  let paymentLoadGen = 0;

  // Add/Edit account sheet state (Host-only)
  let accountSheetOpen = $state(false);
  let editingAccount = $state<PaymentAccountDto | null>(null);
  let formAccountType = $state<PaymentAccountType>('bank');
  let formProviderName = $state('');
  let formAccountNumber = $state('');
  let formAccountHolder = $state('');
  let formNotes = $state('');
  let formIsDefault = $state(true);

  // Delete account confirmation sheet state (Host-only)
  let deletingAccount = $state<PaymentAccountDto | null>(null);

  const quickPickOptions = $derived(
    formAccountType === 'ewallet' ? EWALLET_PRESETS : BANK_PRESETS,
  );

  const numberValidationError = $derived.by(() => {
    if (formAccountNumber.length === 0) return '';
    if (CONTROL_CHAR_RE.test(formAccountNumber)) return t('payment_accounts.invalid_number');
    const trimmed = formAccountNumber.trim();
    if (trimmed.length === 0) return '';
    if (!ACCOUNT_NUMBER_RE.test(trimmed)) return t('payment_accounts.invalid_number');
    return '';
  });

  const isAccountFormValid = $derived.by(() => {
    const provider = formProviderName.trim();
    const number = formAccountNumber.trim();
    const holder = formAccountHolder.trim();
    const note = formNotes.trim();
    if (provider.length < 1 || provider.length > 40 || CONTROL_CHAR_RE.test(formProviderName)) {
      return false;
    }
    if (
      number.length < 1 ||
      number.length > 40 ||
      CONTROL_CHAR_RE.test(formAccountNumber) ||
      !ACCOUNT_NUMBER_RE.test(number)
    ) {
      return false;
    }
    if (holder.length < 1 || holder.length > 80 || CONTROL_CHAR_RE.test(formAccountHolder)) {
      return false;
    }
    if (note.length > 120 || CONTROL_CHAR_RE.test(formNotes)) {
      return false;
    }
    return true;
  });

  $effect(() => {
    void loadExpense(sessionId);
  });

  $effect(() => {
    const host = app.isHost;
    const id = sessionId;
    untrack(() => {
      clearPaymentState();
      if (host && id) {
        void loadPaymentAccounts(id);
      }
    });
  });

  function clearPaymentState() {
    paymentLoadGen += 1;
    allAccounts = [];
    selectedAccountIds = [];
    selectedAccounts = [];
    usesDefaultFallback = false;
    paymentLoading = false;
    paymentBusy = false;
    accountSheetOpen = false;
    editingAccount = null;
    formAccountType = 'bank';
    formProviderName = '';
    formAccountNumber = '';
    formAccountHolder = '';
    formNotes = '';
    formIsDefault = true;
    deletingAccount = null;
    fallbackCopyText = null;
  }

  function applyPaymentAccountsResponse(res: SessionPaymentAccountsResponse) {
    allAccounts = res.allAccounts;
    selectedAccountIds = res.selectedAccountIds;
    selectedAccounts = res.selectedAccounts;
    usesDefaultFallback = res.usesDefaultFallback;
  }

  async function loadPaymentAccounts(id: string) {
    const gen = ++paymentLoadGen;
    paymentLoading = true;
    try {
      const res = await api.getSessionPaymentAccounts(id);
      if (gen !== paymentLoadGen || !app.isHost || sessionId !== id) return;
      applyPaymentAccountsResponse(res);
    } catch (err) {
      if (gen !== paymentLoadGen) return;
      app.handleError(err);
    } finally {
      if (gen === paymentLoadGen) {
        paymentLoading = false;
      }
    }
  }

  async function toggleAccountSelection(accountId: string) {
    if (!app.isHost || paymentBusy) return;
    const prevIds = [...selectedAccountIds];
    const prevAccounts = [...selectedAccounts];
    const prevFallback = usesDefaultFallback;

    const nextSet = new Set(prevIds);
    if (nextSet.has(accountId)) {
      nextSet.delete(accountId);
    } else {
      nextSet.add(accountId);
    }
    const nextIds = allAccounts.filter((a) => nextSet.has(a.id)).map((a) => a.id);
    const nextSelected = allAccounts.filter((a) => nextSet.has(a.id));

    selectedAccountIds = nextIds;
    selectedAccounts = nextSelected;
    usesDefaultFallback = false;
    paymentBusy = true;
    const reqSessionId = sessionId;
    try {
      const res = await api.setSessionPaymentAccounts(reqSessionId, { accountIds: nextIds });
      if (!app.isHost || sessionId !== reqSessionId) return;
      applyPaymentAccountsResponse(res);
    } catch (err) {
      if (app.isHost && sessionId === reqSessionId) {
        selectedAccountIds = prevIds;
        selectedAccounts = prevAccounts;
        usesDefaultFallback = prevFallback;
      }
      app.handleError(err);
    } finally {
      if (app.isHost && sessionId === reqSessionId) {
        paymentBusy = false;
      }
    }
  }

  function openAddAccountSheet() {
    if (!app.isHost || paymentBusy || allAccounts.length >= MAX_PAYMENT_ACCOUNTS) return;
    editingAccount = null;
    formAccountType = 'bank';
    formProviderName = '';
    formAccountNumber = '';
    formAccountHolder = '';
    formNotes = '';
    formIsDefault = true;
    accountSheetOpen = true;
  }

  function openEditAccountSheet(account: PaymentAccountDto) {
    if (!app.isHost || paymentBusy) return;
    editingAccount = account;
    formAccountType = account.accountType;
    formProviderName = account.providerName;
    formAccountNumber = account.accountNumber;
    formAccountHolder = account.accountHolder;
    formNotes = account.notes;
    formIsDefault = account.isDefault;
    accountSheetOpen = true;
  }

  function closeAccountSheet() {
    if (paymentBusy) return;
    accountSheetOpen = false;
    editingAccount = null;
    formAccountType = 'bank';
    formProviderName = '';
    formAccountNumber = '';
    formAccountHolder = '';
    formNotes = '';
    formIsDefault = true;
  }

  async function savePaymentAccount() {
    if (!app.isHost || paymentBusy || !isAccountFormValid) return;
    paymentBusy = true;
    const reqSessionId = sessionId;
    const payload = {
      accountType: formAccountType,
      providerName: formProviderName.trim(),
      accountNumber: formAccountNumber.trim(),
      accountHolder: formAccountHolder.trim(),
      notes: formNotes.trim(),
      isDefault: formIsDefault,
    };
    try {
      if (editingAccount) {
        await api.updatePaymentAccount(editingAccount.id, payload);
      } else {
        await api.createPaymentAccount(payload);
      }
      if (!app.isHost || sessionId !== reqSessionId) return;
      accountSheetOpen = false;
      editingAccount = null;
      formAccountType = 'bank';
      formProviderName = '';
      formAccountNumber = '';
      formAccountHolder = '';
      formNotes = '';
      formIsDefault = true;
      await loadPaymentAccounts(reqSessionId);
      if (!app.isHost || sessionId !== reqSessionId) return;
      app.toast(t('payment_accounts.saved'), 'success');
    } catch (err) {
      app.handleError(err);
    } finally {
      if (app.isHost && sessionId === reqSessionId) {
        paymentBusy = false;
      }
    }
  }

  function openDeleteAccountSheet(account: PaymentAccountDto) {
    if (!app.isHost || paymentBusy) return;
    deletingAccount = account;
  }

  async function confirmDeleteAccount() {
    if (!app.isHost || !deletingAccount || paymentBusy) return;
    paymentBusy = true;
    const reqSessionId = sessionId;
    const targetId = deletingAccount.id;
    try {
      await api.deletePaymentAccount(targetId);
      if (!app.isHost || sessionId !== reqSessionId) return;
      deletingAccount = null;
      await loadPaymentAccounts(reqSessionId);
      if (!app.isHost || sessionId !== reqSessionId) return;
      app.toast(t('payment_accounts.deleted'), 'success');
    } catch (err) {
      app.handleError(err);
    } finally {
      if (app.isHost && sessionId === reqSessionId) {
        paymentBusy = false;
      }
    }
  }

  async function loadExpense(id: string) {
    loading = true;
    try {
      const [expRes, sessRes] = await Promise.all([
        api.getSessionExpense(id),
        api.getSession(id).catch(() => null),
      ]);
      const resolvedSport: Sport = sessRes?.data?.session.sport ?? 'badminton';
      sessionSport = resolvedSport;
      sessionTitle = sessRes?.data?.session.title ?? '';
      applyExpenseResponse(expRes, resolvedSport);
    } catch (err) {
      app.handleError(err);
    } finally {
      loading = false;
    }
  }

  function applyExpenseResponse(res: SessionExpenseResponse, sport: Sport = sessionSport) {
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
      courtFee = 0;
      shuttlecockMode = sport === 'padel' ? 'tube' : 'unit';
      shuttlecockQty = 0;
      shuttlecockUnitPrice = 0;
      extraFee = 0;
      notes = '';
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
    const breakdownLines: string[] = [];
    if (data.summary.shuttlecockCost > 0 || data.summary.extraFee > 0) {
      if (data.summary.courtFee > 0) {
        breakdownLines.push(
          `${t('cost.court_fee')}: ${formatCurrency(data.summary.courtFee, cur, loc)}`,
        );
      }
      if (data.summary.shuttlecockCost > 0) {
        const qty = data.expense?.shuttlecockQty ?? shuttlecockQty;
        const mode = data.expense?.shuttlecockMode ?? shuttlecockMode;
        const modeLbl =
          mode === 'tube'
            ? isPadel
              ? t('cost.padel.by_can')
              : t('cost.by_tube')
            : isPadel
              ? t('cost.padel.by_piece')
              : t('cost.by_piece');
        const qtyPart = qty > 0 ? ` (${qty} · ${modeLbl})` : '';
        breakdownLines.push(
          `${consumableLabel}${qtyPart}: ${formatCurrency(data.summary.shuttlecockCost, cur, loc)}`,
        );
      }
      if (data.summary.extraFee > 0) {
        breakdownLines.push(
          `${extrasLabel}: ${formatCurrency(data.summary.extraFee, cur, loc)}`,
        );
      }
    }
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
      ...breakdownLines,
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
    if (app.isHost && selectedAccounts.length > 0) {
      lines.push('', t('cost.transfer_summary_header'));
      for (const acc of selectedAccounts) {
        const typeLabel =
          acc.accountType === 'ewallet'
            ? t('payment_accounts.type_ewallet')
            : t('payment_accounts.type_bank');
        const noteSuffix = acc.notes.trim() ? ` (${acc.notes.trim()})` : '';
        const line =
          loc === 'id'
            ? `- ${acc.providerName} (${typeLabel}): ${acc.accountNumber} a.n. ${acc.accountHolder}${noteSuffix}`
            : `- ${acc.providerName} (${typeLabel}): ${acc.accountNumber} — ${acc.accountHolder}${noteSuffix}`;
        lines.push(line);
      }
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
              <Select
                id="cost-currency"
                ariaLabel={t('cost.currency')}
                bind:value={currency}
                options={currencyOptions}
              />
            </div>
            <div class="space-y-1">
              <label for="cost-court" class="text-xs font-medium text-muted-foreground">
                {t('cost.court_fee')}
              </label>
              <Input id="cost-court" type="number" inputmode="numeric" min={0} bind:value={courtFee} />
            </div>
          </div>

          <div class="space-y-2">
            <span class="text-xs font-medium text-muted-foreground">{consumableLabel}</span>
            <SegmentedControl
              value={shuttlecockMode}
              options={[
                { value: 'unit', label: consumablePieceLabel },
                { value: 'tube', label: consumablePackLabel },
              ]}
              onchange={(v) => (shuttlecockMode = v as ShuttlecockMode)}
            />
          </div>

          <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div class="space-y-1">
              <span class="text-xs font-medium text-muted-foreground">
                {consumableQtyLabel}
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
                {consumablePriceLabel}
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
              {extrasLabel}
            </label>
            <Input
              id="cost-extra"
              type="number"
              inputmode="numeric"
              min={0}
              placeholder={isPadel ? t('cost.padel.extra_placeholder') : undefined}
              bind:value={extraFee}
            />
          </div>

          <div class="space-y-1">
            <label for="cost-notes" class="text-xs font-medium text-muted-foreground">
              {t('cost.notes')} ({t('common.optional')})
            </label>
            <Input
              id="cost-notes"
              maxlength={200}
              placeholder={isPadel ? t('cost.padel.extra_placeholder') : undefined}
              bind:value={notes}
            />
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
              <span class="text-muted-foreground">
                {consumableLabel}{#if data.expense && data.expense.shuttlecockQty > 0} · {data.expense.shuttlecockQty} ({data.expense.shuttlecockMode === 'tube' ? consumablePackLabel : consumablePieceLabel}){/if}
              </span>
              <span class="font-semibold tabular-nums">
                {formatCurrency(data.summary.shuttlecockCost, cur, i18n.locale)}
              </span>
            </div>
            <div class="flex justify-between py-2">
              <span class="text-muted-foreground">{extrasLabel}</span>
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

    {#if app.isHost}
      <!-- Transfer Accounts (Host-Only) -->
      <div class="space-y-2">
        <div class="flex items-center justify-between gap-2">
          <div class="min-w-0">
            <h2 class="text-base font-semibold text-foreground">{t('cost.transfer_title')}</h2>
            {#if allAccounts.length > 0}
              <p class="text-xs text-muted-foreground">
                {t('cost.transfer_selected_count', {
                  selected: selectedAccountIds.length,
                  total: allAccounts.length,
                })}
              </p>
            {/if}
          </div>
          <Button
            variant="outline"
            size="sm"
            class="min-h-[44px] shrink-0"
            disabled={allAccounts.length >= MAX_PAYMENT_ACCOUNTS || paymentBusy}
            onclick={openAddAccountSheet}
          >
            <Plus size={16} />
            <span>{t('payment_accounts.add_short')}</span>
          </Button>
        </div>

        {#if allAccounts.length >= MAX_PAYMENT_ACCOUNTS}
          <p class="text-xs text-muted-foreground">
            {t('cost.transfer_limit', { max: MAX_PAYMENT_ACCOUNTS })}
          </p>
        {/if}

        {#if paymentLoading && allAccounts.length === 0}
          <div class="h-24 animate-pulse rounded-lg bg-muted"></div>
        {:else if allAccounts.length === 0}
          <Card class="space-y-3 p-5 text-center">
            <div
              class="mx-auto flex h-10 w-10 items-center justify-center rounded-full bg-muted text-muted-foreground"
            >
              <Landmark size={20} strokeWidth={1.75} />
            </div>
            <p class="text-sm text-muted-foreground">{t('cost.transfer_empty')}</p>
            <div>
              <Button
                variant="outline"
                class="min-h-[44px]"
                disabled={paymentBusy}
                onclick={openAddAccountSheet}
              >
                <Plus size={16} />
                <span>{t('payment_accounts.add')}</span>
              </Button>
            </div>
          </Card>
        {:else}
          <Card class="divide-y divide-border overflow-hidden">
            {#each allAccounts as account (account.id)}
              {@const isSelected = selectedAccountIds.includes(account.id)}
              <div class="flex min-h-[68px] items-center gap-3 px-4 py-3">
                <button
                  type="button"
                  role="checkbox"
                  aria-checked={isSelected}
                  aria-label={`${account.providerName} ${account.accountNumber}`}
                  disabled={paymentBusy}
                  class="-ml-2 flex h-11 w-11 shrink-0 items-center justify-center rounded-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
                  onclick={() => void toggleAccountSelection(account.id)}
                >
                  <span
                    class={cn(
                      'flex h-[22px] w-[22px] items-center justify-center rounded-md border transition-colors',
                      isSelected
                        ? 'border-primary bg-primary text-white'
                        : 'border-2 border-input bg-card',
                    )}
                  >
                    {#if isSelected}
                      <Check size={14} strokeWidth={2.5} />
                    {/if}
                  </span>
                </button>

                <div class="min-w-0 flex-1">
                  <div class="flex flex-wrap items-center gap-1.5">
                    <span class="truncate text-sm font-bold text-foreground">
                      {account.providerName}
                    </span>
                    <Badge variant="secondary" class="h-5 px-2 text-[11px]">
                      {#if account.accountType === 'ewallet'}
                        <Wallet size={11} strokeWidth={2} />
                        <span>{t('payment_accounts.type_ewallet')}</span>
                      {:else}
                        <Landmark size={11} strokeWidth={2} />
                        <span>{t('payment_accounts.type_bank')}</span>
                      {/if}
                    </Badge>
                    {#if account.isDefault}
                      <Badge
                        variant="secondary"
                        class="h-5 border-border bg-card px-2 text-[11px] text-foreground"
                      >
                        {t('payment_accounts.default_badge')}
                      </Badge>
                    {/if}
                  </div>
                  <p
                    class="mt-0.5 break-all text-sm font-semibold tracking-tight text-foreground tabular-nums"
                  >
                    {account.accountNumber}
                  </p>
                  <p class="truncate text-xs text-muted-foreground">
                    {t('payment_accounts.holder_prefix', { name: account.accountHolder })}{account.notes.trim()
                      ? ` · ${account.notes.trim()}`
                      : ''}
                  </p>
                </div>

                <div class="shrink-0">
                  <ActionMenu
                    ariaLabel={t('payment_accounts.actions_aria')}
                    disabled={paymentBusy}
                    items={[
                      {
                        id: 'edit',
                        label: t('common.edit'),
                        icon: Pencil,
                        onclick: () => openEditAccountSheet(account),
                      },
                      {
                        id: 'delete',
                        label: t('payment_accounts.delete'),
                        icon: Trash2,
                        destructive: true,
                        dividerBefore: true,
                        onclick: () => openDeleteAccountSheet(account),
                      },
                    ]}
                  />
                </div>
              </div>
            {/each}

            {#if selectedAccountIds.length === 0}
              <div class="border-t border-border bg-muted/60 px-4 py-2.5 text-xs text-muted-foreground">
                {t('cost.transfer_none_selected')}
              </div>
            {:else if usesDefaultFallback}
              <div class="border-t border-border bg-muted/60 px-4 py-2.5 text-xs text-muted-foreground">
                {t('cost.transfer_using_defaults')}
              </div>
            {/if}
          </Card>
        {/if}
      </div>
    {/if}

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

{#if app.isHost}
  <Sheet
    open={accountSheetOpen}
    title={editingAccount ? t('payment_accounts.edit') : t('payment_accounts.add')}
    onClose={closeAccountSheet}
  >
    <div class="space-y-4">
      <div class="space-y-1.5">
        <span class="text-xs font-medium text-muted-foreground">
          {t('payment_accounts.type')}
        </span>
        <SegmentedControl
          value={formAccountType}
          options={[
            { value: 'bank', label: t('payment_accounts.type_bank') },
            { value: 'ewallet', label: t('payment_accounts.type_ewallet') },
          ]}
          onchange={(v) => (formAccountType = v as PaymentAccountType)}
        />
      </div>

      <div class="space-y-1.5">
        <span class="text-xs font-medium text-muted-foreground">
          {t('payment_accounts.quick_pick')}
        </span>
        <div class="flex flex-wrap gap-2">
          {#each quickPickOptions as chip (chip)}
            {@const active = formProviderName.trim().toLowerCase() === chip.toLowerCase()}
            <button
              type="button"
              class={cn(
                'min-h-[44px] rounded-full border px-3.5 text-xs font-semibold transition-colors',
                active
                  ? 'border-primary bg-primary/10 text-primary'
                  : 'border-border bg-card text-foreground hover:bg-muted',
              )}
              onclick={() => (formProviderName = chip)}
            >
              {chip}
            </button>
          {/each}
        </div>
      </div>

      <div class="space-y-1">
        <label for="pa-provider" class="text-xs font-medium text-muted-foreground">
          {t('payment_accounts.provider')} *
        </label>
        <Input
          id="pa-provider"
          type="text"
          maxlength={40}
          placeholder={formAccountType === 'ewallet'
            ? t('payment_accounts.provider_placeholder_ewallet')
            : t('payment_accounts.provider_placeholder_bank')}
          bind:value={formProviderName}
          class="text-base"
        />
      </div>

      <div class="space-y-1">
        <label for="pa-number" class="text-xs font-medium text-muted-foreground">
          {formAccountType === 'ewallet'
            ? t('payment_accounts.number_ewallet')
            : t('payment_accounts.number_bank')} *
        </label>
        <Input
          id="pa-number"
          type="text"
          inputmode="tel"
          maxlength={40}
          placeholder={formAccountType === 'ewallet'
            ? t('payment_accounts.number_placeholder_ewallet')
            : t('payment_accounts.number_placeholder_bank')}
          bind:value={formAccountNumber}
          class="text-base tabular-nums"
          aria-invalid={numberValidationError ? 'true' : undefined}
        />
        {#if numberValidationError}
          <p class="text-xs font-medium text-destructive" role="alert">
            {numberValidationError}
          </p>
        {/if}
      </div>

      <div class="space-y-1">
        <label for="pa-holder" class="text-xs font-medium text-muted-foreground">
          {t('payment_accounts.holder')} *
        </label>
        <Input
          id="pa-holder"
          type="text"
          maxlength={80}
          placeholder={t('payment_accounts.holder_placeholder')}
          bind:value={formAccountHolder}
          class="text-base"
        />
      </div>

      <div class="space-y-1">
        <label for="pa-notes" class="text-xs font-medium text-muted-foreground">
          {t('payment_accounts.notes')} ({t('common.optional')})
        </label>
        <Input
          id="pa-notes"
          type="text"
          maxlength={120}
          placeholder={t('payment_accounts.notes_placeholder')}
          bind:value={formNotes}
          class="text-base"
        />
      </div>

      <div class="flex items-center justify-between gap-3 pt-1">
        <div class="min-w-0">
          <p class="text-sm font-medium text-foreground">{t('payment_accounts.default_label')}</p>
          <p class="text-xs text-muted-foreground">{t('payment_accounts.default_hint')}</p>
        </div>
        <Switch
          checked={formIsDefault}
          disabled={paymentBusy}
          ariaLabel={t('payment_accounts.default_label')}
          onchange={(v) => (formIsDefault = v)}
        />
      </div>
    </div>

    {#snippet footer()}
      <div class="grid grid-cols-2 gap-3">
        <Button
          variant="outline"
          class="h-12 w-full"
          disabled={paymentBusy}
          onclick={closeAccountSheet}
        >
          {t('common.cancel')}
        </Button>
        <Button
          class="h-12 w-full"
          disabled={paymentBusy || !isAccountFormValid}
          onclick={() => void savePaymentAccount()}
        >
          {t('common.save')}
        </Button>
      </div>
    {/snippet}
  </Sheet>

  <Sheet
    open={deletingAccount !== null}
    title={t('payment_accounts.delete_title')}
    onClose={() => {
      if (!paymentBusy) deletingAccount = null;
    }}
  >
    {#if deletingAccount}
      <div class="space-y-3">
        <p class="text-sm font-semibold text-foreground tabular-nums">
          {deletingAccount.providerName} · {deletingAccount.accountNumber}
        </p>
        <p class="text-sm text-muted-foreground">{t('payment_accounts.delete_desc')}</p>
      </div>
    {/if}

    {#snippet footer()}
      <div class="grid grid-cols-2 gap-3">
        <Button
          variant="outline"
          class="h-12 w-full"
          disabled={paymentBusy}
          onclick={() => (deletingAccount = null)}
        >
          {t('common.cancel')}
        </Button>
        <Button
          variant="destructive"
          class="h-12 w-full"
          disabled={paymentBusy}
          onclick={() => void confirmDeleteAccount()}
        >
          {t('payment_accounts.delete')}
        </Button>
      </div>
    {/snippet}
  </Sheet>
{/if}
