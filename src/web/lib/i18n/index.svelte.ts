import type { ErrorCode } from '$shared/types';
import enDict from './en.json';
import idDict from './id.json';

export type Locale = 'id' | 'en';
export type TranslationKey = keyof typeof enDict;

const STORAGE_KEY = 'brm_locale';

const dicts: Record<Locale, Record<string, string>> = {
  en: enDict,
  id: idDict,
};

function detectInitialLocale(): Locale {
  if (typeof window === 'undefined') return 'id';
  try {
    const saved = window.localStorage.getItem(STORAGE_KEY);
    if (saved === 'id' || saved === 'en') return saved;
  } catch {
    // ignore storage errors
  }
  const navLang = (typeof navigator !== 'undefined' ? navigator.language : '').toLowerCase();
  return navLang.startsWith('id') ? 'id' : 'en';
}

class I18nState {
  locale = $state<Locale>(detectInitialLocale());

  setLocale(next: Locale) {
    this.locale = next;
    try {
      window.localStorage.setItem(STORAGE_KEY, next);
      document.documentElement.lang = next;
    } catch {
      // ignore storage errors
    }
  }

  t(key: string, params?: Record<string, string | number>): string {
    const dict = dicts[this.locale] ?? dicts.en;
    let template = dict[key] ?? dicts.en[key] ?? key;
    if (params) {
      for (const [k, v] of Object.entries(params)) {
        template = template.replaceAll(`{${k}}`, String(v));
      }
    }
    return template;
  }

  errorMessage(code?: ErrorCode | string, details?: Record<string, unknown>): string {
    switch (code) {
      case 'INVALID_PIN':
        return this.t('auth.invalid');
      case 'UNAUTHORIZED':
        return this.t('auth.expired');
      case 'RATE_LIMITED': {
        const secs = typeof details?.retryAfterSeconds === 'number' ? details.retryAfterSeconds : 60;
        const minutes = Math.max(1, Math.ceil(secs / 60));
        return this.t('auth.rate_limited', { minutes });
      }
      case 'HOST_PIN_NOT_CONFIGURED':
        return this.t('auth.not_configured');
      case 'INSUFFICIENT_PLAYERS': {
        const required = typeof details?.required === 'number' ? details.required : 4;
        const active = typeof details?.active === 'number' ? details.active : 0;
        return this.t('err.insufficient', { required, active });
      }
      case 'ROUND_ALREADY_STARTED':
        return this.t('live.round_started');
      case 'PAYLOAD_TOO_LARGE':
        return this.t('backup.err_size');
      case 'BACKUP_INVALID':
        return this.t('backup.err_invalid');
      default:
        return this.t('err.generic');
    }
  }
}

export const i18n = new I18nState();

export function t(key: string, params?: Record<string, string | number>): string {
  return i18n.t(key, params);
}
