<script lang="ts">
  import { AlertTriangle, Delete, Eye, EyeOff, Keyboard, Lock } from 'lucide-svelte';
  import { api, ApiClientError } from '$lib/api/client';
  import { i18n, t } from '$lib/i18n/index.svelte';
  import { app } from '$lib/stores/app.svelte';
  import Alert from './ui/Alert.svelte';
  import Button from './ui/Button.svelte';
  import Input from './ui/Input.svelte';
  import Sheet from './ui/Sheet.svelte';

  let pin = $state('');
  let useTextInput = $state(false);
  let showPin = $state(false);
  let busy = $state(false);
  let errorText = $state<string | null>(null);
  let rateLimitedMinutes = $state<number | null>(null);

  $effect(() => {
    if (app.pinModalOpen) {
      pin = '';
      errorText = null;
      rateLimitedMinutes = null;
      busy = false;
      void app.refreshAuth();
    }
  });

  function close() {
    if (busy) return;
    app.pinModalOpen = false;
  }

  function pressDigit(digit: string) {
    if (busy || pin.length >= 32) return;
    errorText = null;
    pin += digit;
  }

  function backspace() {
    if (busy || pin.length === 0) return;
    pin = pin.slice(0, -1);
  }

  async function submit() {
    if (busy || pin.length < 4) return;
    busy = true;
    errorText = null;

    try {
      const status = await api.unlockHost(pin);
      app.isHost = status.isHost;
      app.pinConfigured = status.pinConfigured;
      app.pinModalOpen = false;
      pin = '';
      app.toast(t('auth.on'), 'success');
    } catch (err) {
      if (err instanceof ApiClientError) {
        if (err.code === 'HOST_PIN_NOT_CONFIGURED') {
          app.pinConfigured = false;
        } else if (err.code === 'RATE_LIMITED') {
          const secs =
            typeof err.details?.retryAfterSeconds === 'number'
              ? err.details.retryAfterSeconds
              : 900;
          rateLimitedMinutes = Math.max(1, Math.ceil(secs / 60));
          pin = '';
        } else if (err.code === 'INVALID_PIN') {
          errorText = t('auth.invalid');
          pin = '';
        } else if (err.code === 'NETWORK_ERROR') {
          errorText = t('auth.network');
        } else {
          errorText = i18n.errorMessage(err.code, err.details);
        }
      } else {
        errorText = t('auth.network');
      }
    } finally {
      busy = false;
    }
  }
</script>

<Sheet open={app.pinModalOpen} title={t('auth.title')} onClose={close}>
  {#if !app.pinConfigured}
    <div class="space-y-4">
      <Alert variant="warning">
        <AlertTriangle size={18} class="mt-0.5 shrink-0" />
        <p>{t('auth.not_configured')}</p>
      </Alert>
      <Button variant="outline" class="w-full" onclick={close}>
        {t('common.close')}
      </Button>
    </div>
  {:else if rateLimitedMinutes !== null}
    <div class="space-y-4">
      <Alert variant="destructive">
        <AlertTriangle size={18} class="mt-0.5 shrink-0" />
        <p>{t('auth.rate_limited', { minutes: rateLimitedMinutes })}</p>
      </Alert>
      <Button variant="outline" class="w-full" onclick={close}>
        {t('common.close')}
      </Button>
    </div>
  {:else}
    <div class="space-y-4">
      <p class="text-sm text-muted-foreground">{t('auth.body')}</p>

      {#if errorText}
        <Alert variant="destructive">
          <AlertTriangle size={18} class="mt-0.5 shrink-0" />
          <p>{errorText}</p>
        </Alert>
      {/if}

      {#if useTextInput}
        <form
          class="space-y-3"
          onsubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          <div class="relative">
            <Input
              type={showPin ? 'text' : 'password'}
              bind:value={pin}
              placeholder={t('auth.pin_label')}
              autocomplete="current-password"
              aria-label={t('auth.pin_label')}
              class="pr-12"
            />
            <button
              type="button"
              aria-label={showPin ? t('auth.hide') : t('auth.show')}
              class="absolute right-1 top-0.5 inline-flex h-11 w-11 items-center justify-center rounded-sm text-muted-foreground hover:text-foreground"
              onclick={() => (showPin = !showPin)}
            >
              {#if showPin}
                <EyeOff size={18} />
              {:else}
                <Eye size={18} />
              {/if}
            </button>
          </div>
          <Button type="submit" class="w-full" disabled={busy || pin.length < 4}>
            <Lock size={16} />
            <span>{busy ? t('auth.checking') : t('auth.unlock')}</span>
          </Button>
        </form>
      {:else}
        <!-- PIN dot display -->
        <div
          class="flex h-14 items-center justify-center gap-2.5 rounded-md border border-border bg-muted px-4"
          aria-label={t('auth.pin_label')}
        >
          {#if pin.length === 0}
            <span class="text-sm text-muted-foreground">{t('auth.pin_label')}</span>
          {:else}
            {#each Array(Math.min(pin.length, 12)) as _, idx (idx)}
              <span class="h-3 w-3 rounded-full bg-primary"></span>
            {/each}
          {/if}
        </div>

        <!-- 3x4 courtside numpad -->
        <div class="grid grid-cols-3 gap-2">
          {#each ['1', '2', '3', '4', '5', '6', '7', '8', '9'] as digit (digit)}
            <button
              type="button"
              disabled={busy}
              class="h-14 rounded-md border border-border bg-card text-xl font-semibold text-foreground transition-colors hover:bg-muted active:bg-primary-soft"
              onclick={() => pressDigit(digit)}
            >
              {digit}
            </button>
          {/each}
          <button
            type="button"
            disabled={busy || pin.length === 0}
            aria-label={t('common.delete')}
            class="flex h-14 items-center justify-center rounded-md border border-border bg-muted text-foreground transition-colors hover:bg-border/60 disabled:opacity-40"
            onclick={backspace}
          >
            <Delete size={20} />
          </button>
          <button
            type="button"
            disabled={busy}
            class="h-14 rounded-md border border-border bg-card text-xl font-semibold text-foreground transition-colors hover:bg-muted active:bg-primary-soft"
            onclick={() => pressDigit('0')}
          >
            0
          </button>
          <Button
            class="h-14 rounded-md"
            disabled={busy || pin.length < 4}
            onclick={() => void submit()}
          >
            {busy ? '…' : t('auth.unlock')}
          </Button>
        </div>
      {/if}

      <div class="flex justify-center pt-1">
        <button
          type="button"
          class="inline-flex min-h-[44px] items-center gap-1.5 px-3 text-sm font-medium text-muted-foreground hover:text-foreground"
          onclick={() => (useTextInput = !useTextInput)}
        >
          <Keyboard size={16} />
          <span>{useTextInput ? t('auth.use_numpad') : t('auth.use_letters')}</span>
        </button>
      </div>
    </div>
  {/if}
</Sheet>
