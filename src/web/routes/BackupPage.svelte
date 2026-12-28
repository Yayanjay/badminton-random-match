<script lang="ts">
  import { AlertTriangle, CheckCircle2, Download, Lock, Upload } from 'lucide-svelte';
  import { api, ApiClientError } from '$lib/api/client';
  import { t } from '$lib/i18n/index.svelte';
  import { app } from '$lib/stores/app.svelte';
  import type { BackupEnvelopeV1 } from '$shared/types';
  import Alert from '$lib/components/ui/Alert.svelte';
  import Button from '$lib/components/ui/Button.svelte';
  import Card from '$lib/components/ui/Card.svelte';
  import ConfirmDialog from '$lib/components/ui/ConfirmDialog.svelte';

  const MAX_BYTES = 5 * 1024 * 1024;

  let exporting = $state(false);
  let importing = $state(false);
  let checking = $state(false);
  let pendingEnvelope = $state<BackupEnvelopeV1 | null>(null);
  let importError = $state<string | null>(null);
  let importSuccessSessions = $state<number | null>(null);
  let confirmOpen = $state(false);
  let fileInputEl = $state<HTMLInputElement | null>(null);

  async function handleExport() {
    if (exporting) return;
    exporting = true;
    try {
      const { blob, filename } = await api.exportBackup();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      app.toast(t('backup.exported'), 'success');
    } catch (err) {
      app.handleError(err);
    } finally {
      exporting = false;
    }
  }

  async function handleFileChange(e: Event) {
    const input = e.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    pendingEnvelope = null;
    importError = null;
    importSuccessSessions = null;
    if (!file) return;

    if (file.size > MAX_BYTES) {
      importError = t('backup.err_size');
      return;
    }

    checking = true;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as Partial<BackupEnvelopeV1>;
      if (
        parsed?.schemaVersion !== 1 ||
        (parsed?.app !== 'courtmatch' && parsed?.app !== 'badminton-random-match') ||
        !parsed?.data ||
        !Array.isArray(parsed.data.clubs) ||
        !Array.isArray(parsed.data.players) ||
        !Array.isArray(parsed.data.sessions)
      ) {
        importError = t('backup.err_invalid');
        return;
      }
      pendingEnvelope = parsed as BackupEnvelopeV1;
    } catch {
      importError = t('backup.err_invalid');
    } finally {
      checking = false;
    }
  }

  async function confirmImport() {
    if (!pendingEnvelope || importing) return;
    importing = true;
    importError = null;
    try {
      const res = await api.importBackup(pendingEnvelope);
      confirmOpen = false;
      importSuccessSessions = res.counts.sessions ?? pendingEnvelope.data.sessions.length;
      pendingEnvelope = null;
      if (fileInputEl) fileInputEl.value = '';
      await app.refreshActiveSession(true);
      app.toast(t('backup.done', { n: importSuccessSessions }), 'success');
    } catch (err) {
      confirmOpen = false;
      if (err instanceof ApiClientError) {
        if (err.code === 'PAYLOAD_TOO_LARGE') {
          importError = t('backup.err_size');
        } else if (err.code === 'BACKUP_INVALID') {
          importError = t('backup.err_refs');
        } else {
          app.handleError(err);
        }
      } else {
        app.handleError(err);
      }
    } finally {
      importing = false;
    }
  }
</script>

<div class="space-y-4">
  <p class="text-sm text-muted-foreground">{t('backup.intro')}</p>

  {#if !app.isHost}
    <Card class="p-6 text-center">
      <p class="text-sm text-muted-foreground">{t('roster.host_needed')}</p>
      <div class="mt-4">
        <Button onclick={() => (app.pinModalOpen = true)}>
          <Lock size={16} />
          <span>{t('roster.unlock_cta')}</span>
        </Button>
      </div>
    </Card>
  {:else}
    <!-- Export Card -->
    <Card class="space-y-3 p-4">
      <h2 class="text-base font-semibold text-foreground">{t('backup.export')}</h2>
      <p class="text-xs text-muted-foreground">{t('backup.private')}</p>
      <Button class="w-full" disabled={exporting} onclick={() => void handleExport()}>
        <Download size={17} />
        <span>{t('backup.export')}</span>
      </Button>
    </Card>

    <!-- Import Card -->
    <Card class="space-y-3 p-4">
      <h2 class="text-base font-semibold text-foreground">{t('backup.import')}</h2>
      <p class="text-xs text-muted-foreground">{t('backup.limit')}</p>

      <input
        bind:this={fileInputEl}
        type="file"
        accept="application/json,.json"
        class="hidden"
        onchange={(e) => void handleFileChange(e)}
      />

      <Button
        variant="outline"
        class="w-full"
        disabled={checking || importing}
        onclick={() => fileInputEl?.click()}
      >
        <Upload size={17} />
        <span>{checking ? t('backup.checking') : t('backup.import')}</span>
      </Button>

      {#if importError}
        <Alert variant="destructive">
          <AlertTriangle size={18} class="mt-0.5 shrink-0" />
          <p>{importError}</p>
        </Alert>
      {/if}

      {#if importSuccessSessions !== null}
        <Alert variant="success">
          <CheckCircle2 size={18} class="mt-0.5 shrink-0" />
          <p>{t('backup.done', { n: importSuccessSessions })}</p>
        </Alert>
      {/if}

      {#if pendingEnvelope}
        <div class="space-y-3 rounded-md border border-warning-border bg-warning-soft p-3.5 text-sm text-warning-foreground">
          <p class="font-semibold">{t('backup.replace_warn')}</p>
          <p class="text-xs">
            {t('backup.preview_counts', {
              clubs: pendingEnvelope.data.clubs.length,
              players: pendingEnvelope.data.players.length,
              sessions: pendingEnvelope.data.sessions.length,
            })}
          </p>
          <Button
            variant="destructive"
            class="w-full"
            disabled={importing}
            onclick={() => (confirmOpen = true)}
          >
            {importing ? t('backup.importing') : t('backup.replace')}
          </Button>
        </div>
      {/if}
    </Card>
  {/if}
</div>

<ConfirmDialog
  open={confirmOpen}
  title={t('backup.replace')}
  description={t('backup.replace_confirm')}
  confirmLabel={t('backup.replace')}
  destructive
  busy={importing}
  onConfirm={() => void confirmImport()}
  onCancel={() => (confirmOpen = false)}
/>
