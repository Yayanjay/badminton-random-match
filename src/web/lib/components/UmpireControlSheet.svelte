<script lang="ts">
  import {
    AlertTriangle,
    Copy,
    Link2,
    Monitor,
    RefreshCw,
    ShieldOff,
  } from 'lucide-svelte';
  import { api, ApiClientError } from '$lib/api/client';
  import { i18n, t } from '$lib/i18n/index.svelte';
  import { app } from '$lib/stores/app.svelte';
  import {
    copyTextToClipboard,
    getCourtScoreboardUrl,
    getCourtUmpireUrl,
  } from '$lib/utils';
  import type { SessionDto } from '$shared/types';
  import Alert from './ui/Alert.svelte';
  import Button from './ui/Button.svelte';
  import Card from './ui/Card.svelte';
  import ConfirmDialog from './ui/ConfirmDialog.svelte';
  import Input from './ui/Input.svelte';
  import Sheet from './ui/Sheet.svelte';

  interface Props {
    open: boolean;
    session: SessionDto;
    onClose: () => void;
    onChanged: () => Promise<void> | void;
  }

  let { open, session, onClose, onChanged }: Props = $props();

  // Plaintext PIN is held in component memory ONLY (never persisted to storage)
  let freshPin = $state<string | null>(null);
  let freshPinSessionId = $state<string | null>(null);

  let customPin = $state('');
  let formError = $state<string | null>(null);
  let busy = $state(false);
  let rotateConfirmOpen = $state(false);
  let disableConfirmOpen = $state(false);
  let fallbackCopyText = $state<string | null>(null);

  const isEnabled = $derived(Boolean(session.umpireEnabled));
  const visibleFreshPin = $derived(
    isEnabled && freshPin && freshPinSessionId === session.id ? freshPin : null,
  );
  const courtNumbers = $derived(
    Array.from({ length: Math.max(1, session.courtCount) }, (_, idx) => idx + 1),
  );

  $effect(() => {
    if (freshPinSessionId && freshPinSessionId !== session.id) {
      freshPin = null;
      freshPinSessionId = null;
    }
  });

  $effect(() => {
    if (!open) {
      formError = null;
      fallbackCopyText = null;
    }
  });

  function sanitizePinInput(raw: string): string {
    return raw.replace(/\D/g, '').slice(0, 6);
  }

  async function enableUmpire() {
    if (busy) return;
    formError = null;
    fallbackCopyText = null;

    const trimmed = customPin.trim();
    if (trimmed.length > 0 && !/^\d{4,6}$/.test(trimmed)) {
      formError = t('umpire.err_invalid_custom_pin');
      return;
    }

    busy = true;
    try {
      const payload = trimmed.length > 0 ? { enabled: true, pin: trimmed } : { enabled: true };
      const res = await api.setUmpirePin(session.id, payload);
      freshPin = res.pin ?? null;
      freshPinSessionId = session.id;
      customPin = '';
      await onChanged();
      app.toast(t('umpire.enabled_toast'), 'success');
    } catch (err) {
      if (err instanceof ApiClientError && err.code === 'SESSION_NOT_ACTIVE') {
        formError = t('umpire.err_session_ended');
      } else if (err instanceof ApiClientError && err.code === 'VALIDATION_ERROR') {
        formError = t('umpire.err_invalid_custom_pin');
      } else {
        app.handleError(err);
      }
    } finally {
      busy = false;
    }
  }

  async function rotatePin() {
    if (busy) return;
    rotateConfirmOpen = false;
    formError = null;
    fallbackCopyText = null;
    busy = true;
    try {
      const res = await api.setUmpirePin(session.id, { enabled: true });
      freshPin = res.pin ?? null;
      freshPinSessionId = session.id;
      await onChanged();
      app.toast(t('umpire.enabled_toast'), 'success');
    } catch (err) {
      app.handleError(err);
    } finally {
      busy = false;
    }
  }

  async function disableUmpire() {
    if (busy) return;
    disableConfirmOpen = false;
    formError = null;
    fallbackCopyText = null;
    busy = true;
    try {
      await api.setUmpirePin(session.id, { enabled: false });
      freshPin = null;
      freshPinSessionId = null;
      await onChanged();
      app.toast(t('umpire.disabled_toast'), 'success');
    } catch (err) {
      app.handleError(err);
    } finally {
      busy = false;
    }
  }

  async function copyWithFallback(text: string, toastMessage: string) {
    fallbackCopyText = null;
    const ok = await copyTextToClipboard(text);
    if (ok) {
      app.toast(toastMessage, 'success');
    } else {
      fallbackCopyText = text;
    }
  }

  async function copyPin() {
    if (!visibleFreshPin) return;
    await copyWithFallback(visibleFreshPin, t('umpire.pin_copied'));
  }

  async function copyUmpireLink(courtNumber: number) {
    const url = getCourtUmpireUrl(session.id, courtNumber);
    await copyWithFallback(url, t('umpire.umpire_link_copied', { n: courtNumber }));
  }

  async function copyScoreboardLink(courtNumber: number) {
    const url = getCourtScoreboardUrl(session.id, courtNumber);
    await copyWithFallback(url, t('umpire.scoreboard_link_copied', { n: courtNumber }));
  }
</script>

<Sheet {open} title={t('umpire.sheet_title')} {onClose}>
  <div class="space-y-4">
    {#if formError}
      <Alert variant="destructive">
        <AlertTriangle size={18} class="mt-0.5 shrink-0" />
        <p>{formError}</p>
      </Alert>
    {/if}

    {#if !isEnabled}
      <!-- STATE A: DISABLED -->
      <p class="text-sm leading-5 text-muted-foreground">
        {t('umpire.sheet_desc')}
      </p>

      <form
        class="space-y-3"
        onsubmit={(e) => {
          e.preventDefault();
          void enableUmpire();
        }}
      >
        <div class="space-y-1.5">
          <label for="umpire-custom-pin" class="block text-sm font-medium text-foreground">
            {t('umpire.custom_pin_label')}
          </label>
          <Input
            id="umpire-custom-pin"
            type="text"
            inputmode="numeric"
            autocomplete="off"
            maxlength={6}
            value={customPin}
            placeholder={t('umpire.custom_pin_placeholder')}
            class="text-base tabular-nums"
            disabled={busy}
            oninput={(e) => {
              const cleaned = sanitizePinInput((e.currentTarget as HTMLInputElement).value);
              customPin = cleaned;
              (e.currentTarget as HTMLInputElement).value = cleaned;
              formError = null;
            }}
          />
        </div>

        <Button type="submit" class="w-full" disabled={busy}>
          {busy ? i18n.t('common.loading') : t('umpire.enable')}
        </Button>
      </form>
    {:else}
      <!-- STATE B: ENABLED -->
      <div class="space-y-3 rounded-xl bg-muted p-4">
        <div class="flex items-center justify-between gap-2">
          <span class="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            {t('umpire.pin_label')}
          </span>
          <span
            class="inline-flex items-center gap-1.5 rounded-full bg-card px-2.5 py-0.5 text-xs font-semibold text-foreground"
          >
            <span
              class="h-2 w-2 rounded-full bg-[#B8E635] ring-1 ring-slate-900/20"
              aria-hidden="true"
            ></span>
            <span>{t('umpire.pin_active')}</span>
          </span>
        </div>

        {#if visibleFreshPin}
          <div class="flex items-center justify-between gap-3">
            <span
              data-testid="umpire-fresh-pin"
              class="text-[28px] font-extrabold leading-none tracking-[0.25em] text-foreground tabular-nums"
            >
              {visibleFreshPin}
            </span>
            <Button
              variant="outline"
              size="sm"
              class="h-11 min-w-[44px] shrink-0"
              onclick={() => void copyPin()}
            >
              <Copy size={15} strokeWidth={1.75} />
              <span>{t('umpire.copy_pin')}</span>
            </Button>
          </div>
          <p class="text-xs text-muted-foreground">
            {t('umpire.pin_shown_once')}
          </p>
        {:else}
          <div class="flex items-center justify-between gap-3 py-1">
            <span
              data-testid="umpire-masked-pin"
              class="text-2xl font-bold leading-none tracking-[0.3em] text-muted-foreground"
              aria-label={t('umpire.pin_label')}
            >
              • • • •
            </span>
          </div>
          <p class="text-xs text-muted-foreground">
            {t('umpire.pin_hidden_note')}
          </p>
        {/if}
      </div>

      <div class="grid grid-cols-2 gap-2">
        <Button
          variant="outline"
          size="sm"
          class="h-11 w-full"
          disabled={busy}
          onclick={() => (rotateConfirmOpen = true)}
        >
          <RefreshCw size={15} strokeWidth={1.75} />
          <span>{t('umpire.new_pin')}</span>
        </Button>
        <Button
          variant="destructive"
          size="sm"
          class="h-11 w-full"
          disabled={busy}
          onclick={() => (disableConfirmOpen = true)}
        >
          <ShieldOff size={15} strokeWidth={1.75} />
          <span>{t('umpire.disable')}</span>
        </Button>
      </div>

      <div class="space-y-2 pt-1">
        <h3 class="text-sm font-semibold text-foreground">
          {t('umpire.court_links_title')}
        </h3>

        <Card class="overflow-hidden">
          <div class="divide-y divide-border">
            {#each courtNumbers as courtNum (courtNum)}
              <div
                class="flex min-h-[60px] flex-wrap items-center justify-between gap-2 px-3.5 py-2.5"
                data-testid={`umpire-court-row-${courtNum}`}
              >
                <span class="text-[15px] font-semibold text-foreground tabular-nums">
                  {t('live.court', { n: courtNum })}
                </span>
                <div class="flex shrink-0 items-center gap-2">
                  <Button
                    variant="outline"
                    size="sm"
                    class="h-11 px-3"
                    aria-label={`${t('live.court', { n: courtNum })} — ${t('umpire.copy_umpire_link')}`}
                    data-testid={`copy-umpire-link-${courtNum}`}
                    onclick={() => void copyUmpireLink(courtNum)}
                  >
                    <Link2 size={15} strokeWidth={1.75} />
                    <span>{t('umpire.copy_umpire_link')}</span>
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    class="h-11 px-3"
                    aria-label={`${t('live.court', { n: courtNum })} — ${t('umpire.copy_scoreboard_link')}`}
                    data-testid={`copy-scoreboard-link-${courtNum}`}
                    onclick={() => void copyScoreboardLink(courtNum)}
                  >
                    <Monitor size={15} strokeWidth={1.75} />
                    <span>{t('umpire.copy_scoreboard_link')}</span>
                  </Button>
                </div>
              </div>
            {/each}
          </div>
        </Card>
      </div>
    {/if}

    {#if fallbackCopyText}
      <div class="space-y-1.5 rounded-lg border border-border bg-muted/60 p-3">
        <p class="text-xs font-medium text-muted-foreground">{t('umpire.copy_fallback')}</p>
        <textarea
          readonly
          rows={2}
          class="w-full resize-none rounded-sm border border-input bg-card p-2 text-xs text-foreground"
          value={fallbackCopyText}
          onclick={(e) => (e.currentTarget as HTMLTextAreaElement).select()}
        ></textarea>
      </div>
    {/if}
  </div>
</Sheet>

<ConfirmDialog
  open={rotateConfirmOpen}
  title={t('umpire.new_pin_confirm')}
  description={t('umpire.new_pin_desc')}
  confirmLabel={t('umpire.new_pin')}
  {busy}
  onConfirm={() => void rotatePin()}
  onCancel={() => (rotateConfirmOpen = false)}
/>

<ConfirmDialog
  open={disableConfirmOpen}
  title={t('umpire.disable_confirm')}
  description={t('umpire.disable_desc')}
  confirmLabel={t('umpire.disable')}
  destructive={true}
  {busy}
  onConfirm={() => void disableUmpire()}
  onCancel={() => (disableConfirmOpen = false)}
/>
