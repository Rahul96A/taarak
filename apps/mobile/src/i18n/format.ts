import type { Lang } from '../astro/names';

const locale = (lang: Lang): string => (lang === 'hi' ? 'hi-IN' : 'en-IN');

/** "9 Dec 2026, 10:00 am" (Indian day-month order, no seconds). */
export function formatDateTime(iso: string, lang: Lang): string {
  return new Date(iso).toLocaleString(locale(lang), { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' });
}

/** "9 Dec, 10:00 am" for compact slot chips. */
export function formatSlot(iso: string, lang: Lang): string {
  return new Date(iso).toLocaleString(locale(lang), { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
}

export function formatTime(iso: string, lang: Lang): string {
  return new Date(iso).toLocaleTimeString(locale(lang), { hour: 'numeric', minute: '2-digit' });
}
