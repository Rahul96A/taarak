const pad = (s: string): string => s.padStart(2, '0');

export interface ParseDateOptions {
  /** Birth dates must not be in the future; slot dates may be. */
  allowFuture?: boolean;
  /** Injected for tests. */
  today?: Date;
}

/** Validates a day/month/year entered in three fields and returns ISO `YYYY-MM-DD`. */
export function parseDate(d: string, m: string, y: string, opts: ParseDateOptions = {}): string | null {
  if (!/^\d{1,2}$/.test(d) || !/^\d{1,2}$/.test(m) || !/^\d{4}$/.test(y)) return null;
  const day = Number(d), month = Number(m), year = Number(y);
  if (year < 1800 || year > 2200) return null;
  const dt = new Date(Date.UTC(year, month - 1, day));
  if (dt.getUTCFullYear() !== year || dt.getUTCMonth() !== month - 1 || dt.getUTCDate() !== day) return null;
  const iso = `${year}-${pad(String(month))}-${pad(String(day))}`;
  if (!opts.allowFuture) {
    const now = opts.today ?? new Date();
    const todayIso = `${now.getFullYear()}-${pad(String(now.getMonth() + 1))}-${pad(String(now.getDate()))}`;
    if (iso > todayIso) return null;
  }
  return iso;
}

/** Validates a 12-hour clock time and returns 24-hour `HH:mm`. */
export function parseTime(h: string, m: string, pm: boolean): string | null {
  if (!/^\d{1,2}$/.test(h) || !/^\d{1,2}$/.test(m)) return null;
  const hour = Number(h), minute = Number(m);
  if (hour < 1 || hour > 12 || minute > 59) return null;
  const h24 = (hour % 12) + (pm ? 12 : 0);
  return `${pad(String(h24))}:${pad(String(minute))}`;
}
