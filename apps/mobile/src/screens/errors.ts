import { ApiError } from '../api/client';
import type { StringKey } from '../i18n/strings';

export function errorText(e: unknown, t: (k: StringKey) => string): string {
  if (e instanceof ApiError) {
    if (e.status === 0) return t('errorNetwork');
    if (e.code === 'birth_time_skipped_by_clock_change') return t('skippedTime');
  }
  return t('errorGeneric');
}
