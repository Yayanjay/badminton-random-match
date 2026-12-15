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
