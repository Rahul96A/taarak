import { DateTime, IANAZone } from 'luxon';

export interface LocalBirth {
  date: string; // YYYY-MM-DD
  time: string; // HH:mm (24h)
}

export type ResolvedTime =
  | { kind: 'ok'; utc: Date; offsetMinutes: number; abbreviation: string }
  | { kind: 'ambiguous'; options: { utc: Date; offsetMinutes: number; abbreviation: string }[] }
  | { kind: 'nonexistent' };

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;

export function parseLocal(b: LocalBirth): { year: number; month: number; day: number; hour: number; minute: number } {
  const d = DATE_RE.exec(b.date);
  const t = TIME_RE.exec(b.time);
  if (!d || !t) throw new Error('invalid date or time');
  const parts = { year: +d[1]!, month: +d[2]!, day: +d[3]!, hour: +t[1]!, minute: +t[2]! };
  const check = DateTime.fromObject(parts, { zone: 'utc' });
  if (!check.isValid || check.day !== parts.day) throw new Error('invalid calendar date');
  return parts;
}

/**
 * Converts a local civil birth time to UTC using the IANA tz database's *historical* rules for the zone
 * (e.g. Asia/Kolkata was UTC+6:30 during 1942-45 war time, and used local mean times before 1906).
 * Detects times that occurred twice (clock set back) or never (clock set forward).
 */
export function resolveBirthTime(b: LocalBirth, zone: string): ResolvedTime {
  if (!IANAZone.isValidZone(zone)) throw new Error('unknown time zone');
  const p = parseLocal(b);
  const tz = IANAZone.create(zone);
  const naiveUtcMs = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute);
  const offsets = new Set<number>();
  for (let h = -36; h <= 36; h += 3) offsets.add(tz.offset(naiveUtcMs + h * 3600000));
  const matches: { utc: Date; offsetMinutes: number; abbreviation: string }[] = [];
  for (const off of offsets) {
    const utcMs = naiveUtcMs - off * 60000;
    if (tz.offset(utcMs) === off) {
      matches.push({ utc: new Date(utcMs), offsetMinutes: off, abbreviation: tz.offsetName(utcMs, { format: 'short' }) ?? '' });
    }
  }
  matches.sort((a, b) => a.utc.getTime() - b.utc.getTime());
  if (matches.length === 0) return { kind: 'nonexistent' };
  if (matches.length === 1) return { kind: 'ok', ...matches[0]! };
  return { kind: 'ambiguous', options: matches };
}

export function formatOffset(minutes: number): string {
  const sign = minutes < 0 ? '-' : '+';
  const m = Math.abs(minutes);
  const hh = String(Math.floor(m / 60)).padStart(2, '0');
  const mm = String(Math.floor(m % 60)).padStart(2, '0');
  const ss = Math.round((m % 1) * 60);
  return `UTC${sign}${hh}:${mm}${ss ? `:${String(ss).padStart(2, '0')}` : ''}`;
}
