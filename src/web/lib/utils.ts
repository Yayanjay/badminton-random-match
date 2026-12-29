import { type ClassValue, clsx } from 'clsx';
import { twMerge } from 'tailwind-merge';

export function cn(...inputs: ClassValue[]): string {
  return twMerge(clsx(inputs));
}

export function formatCurrency(amount: number, currency = 'IDR', locale = 'id'): string {
  const intlLocale = locale === 'id' ? 'id-ID' : 'en-US';
  const cur = (currency || 'IDR').toUpperCase();
  try {
    return new Intl.NumberFormat(intlLocale, {
      style: 'currency',
      currency: cur,
      maximumFractionDigits: cur === 'IDR' || cur === 'JPY' || cur === 'KRW' ? 0 : 2,
    }).format(amount);
  } catch {
    return `${cur} ${new Intl.NumberFormat(intlLocale).format(amount)}`;
  }
}

export function formatDate(iso: string, locale = 'id'): string {
  const intlLocale = locale === 'id' ? 'id-ID' : 'en-GB';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return new Intl.DateTimeFormat(intlLocale, {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  }).format(d);
}

export function formatTime(date: Date, locale = 'id'): string {
  const intlLocale = locale === 'id' ? 'id-ID' : 'en-GB';
  return new Intl.DateTimeFormat(intlLocale, {
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
}

export function getClubLeaderboardUrl(clubId: string): string {
  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  return `${origin}/leaderboard/${encodeURIComponent(clubId)}`;
}

export function getSessionLeaderboardUrl(sessionId: string): string {
  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  return `${origin}/leaderboard/session/${encodeURIComponent(sessionId)}`;
}

export function getCourtUmpireUrl(sessionId: string, courtNumber: number): string {
  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  return `${origin}/umpire/${encodeURIComponent(sessionId)}/court/${encodeURIComponent(String(courtNumber))}`;
}

export function getCourtScoreboardUrl(sessionId: string, courtNumber: number): string {
  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  return `${origin}/scoreboard/${encodeURIComponent(sessionId)}/court/${encodeURIComponent(String(courtNumber))}`;
}

export async function copyTextToClipboard(text: string): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fall through to textarea fallback
    }
  }
  if (typeof document === 'undefined') return false;
  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.top = '-9999px';
    textarea.style.left = '-9999px';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.focus();
    textarea.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}
