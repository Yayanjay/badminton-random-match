<script lang="ts">
  import { t } from '$lib/i18n/index.svelte';
  import Card from '$lib/components/ui/Card.svelte';
</script>

<div class="space-y-4">
  <Card class="space-y-3 p-5">
    <div class="space-y-1">
      <h2 class="text-lg font-bold text-foreground">{t('app.name')}</h2>
      <p class="text-sm text-muted-foreground">{t('app.tagline')}</p>
    </div>
    <p class="text-sm leading-6 text-muted-foreground">{t('about.license')}</p>
    <div class="pt-2 text-xs text-muted-foreground">
      <p>MIT License · Self-hosted (Cloudflare Workers + D1 or Docker + SQLite)</p>
    </div>
  </Card>
</div>
