import { randomUUID } from 'node:crypto';
import { CALC_VERSION, computeChart, type ChartCalc } from '../astro/chart.js';
import type { Lang } from '../astro/names.js';
import type { Db } from '../db/db.js';
import { cityLabel, getCity, type City } from '../geo/cities.js';
import { formatOffset, resolveBirthTime } from '../geo/timezone.js';
import { renderKundaliPdf } from '../pdf/render.js';
import type { ReportStorage } from '../storage/storage.js';
import { sha256Hex } from '../util/crypto.js';
import { HttpError, badRequest, notFound } from '../util/errors.js';

const RENDER_VERSION = 'pdf/1';

export interface PlaceResolution {
  city: City;
  label: string;
  timezone: string;
  status: 'ok' | 'ambiguous' | 'nonexistent';
  options: { choice: 'earlier' | 'later' | 'only'; utc: string; offsetMinutes: number; offsetLabel: string; abbreviation: string }[];
}

export async function resolvePlace(db: Db, cityId: number, birthDate: string, birthTime: string): Promise<PlaceResolution> {
  const city = await getCity(db, cityId);
  if (!city) throw notFound('city_not_found');
  let r;
  try {
    r = resolveBirthTime({ date: birthDate, time: birthTime }, city.timezone);
  } catch {
    throw badRequest('invalid_birth_time');
  }
  const opt = (choice: 'earlier' | 'later' | 'only', o: { utc: Date; offsetMinutes: number; abbreviation: string }) => ({
    choice,
    utc: o.utc.toISOString(),
    offsetMinutes: o.offsetMinutes,
    offsetLabel: formatOffset(o.offsetMinutes),
    abbreviation: o.abbreviation,
  });
  const base = { city, label: cityLabel(city), timezone: city.timezone };
  if (r.kind === 'ok') return { ...base, status: 'ok', options: [opt('only', r)] };
  if (r.kind === 'ambiguous') return { ...base, status: 'ambiguous', options: [opt('earlier', r.options[0]!), opt('later', r.options[r.options.length - 1]!)] };
  return { ...base, status: 'nonexistent', options: [] };
}

export interface KundaliRow {
  id: string;
  user_id: string;
  name: string;
  gender: string;
  birth_date: string;
  birth_time: string;
  place_label: string;
  lat: number;
  lon: number;
  timezone: string;
  utc_offset_minutes: number;
  birth_utc: Date;
  calc: ChartCalc;
  calc_version: string;
  created_at: Date;
}

export interface CreateKundaliInput {
  name: string;
  gender: 'male' | 'female' | 'other' | 'unspecified';
  birthDate: string;
  birthTime: string;
  cityId: number;
  timeChoice?: 'earlier' | 'later';
}

export async function createKundali(db: Db, userId: string, input: CreateKundaliInput): Promise<KundaliRow> {
  const place = await resolvePlace(db, input.cityId, input.birthDate, input.birthTime);
  if (place.status === 'nonexistent') throw badRequest('birth_time_skipped_by_clock_change');
  let chosen = place.options[0]!;
  if (place.status === 'ambiguous') {
    if (!input.timeChoice) throw new HttpError(409, 'birth_time_ambiguous');
    chosen = place.options.find((o) => o.choice === input.timeChoice)!;
  }
  const birthUtc = new Date(chosen.utc);
  const calc = computeChart({
    birthUtc,
    lat: place.city.lat,
    lon: place.city.lon,
    timezone: place.timezone,
    utcOffsetMinutes: chosen.offsetMinutes,
  });
  const id = randomUUID();
  const r = await db.query<KundaliRow>(
    `INSERT INTO kundalis (id, user_id, name, gender, birth_date, birth_time, city_id, place_label, lat, lon, timezone,
                           utc_offset_minutes, birth_utc, calc, calc_version)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)
     RETURNING *`,
    [id, userId, input.name, input.gender, input.birthDate, `${input.birthTime}:00`, place.city.id, place.label, place.city.lat,
      place.city.lon, place.timezone, chosen.offsetMinutes, birthUtc, JSON.stringify(calc), CALC_VERSION],
  );
  return r.rows[0]!;
}

/** Owner-scoped lookup: another user's report is indistinguishable from a missing one. */
export async function getOwnedKundali(db: Db, userId: string, id: string): Promise<KundaliRow> {
  const r = await db.query<KundaliRow>('SELECT * FROM kundalis WHERE id = $1 AND user_id = $2', [id, userId]);
  if (!r.rows[0]) throw notFound('kundali_not_found');
  return r.rows[0];
}

export function toApi(k: KundaliRow, access: string) {
  return {
    id: k.id,
    name: k.name,
    gender: k.gender,
    birthDate: k.birth_date,
    birthTime: k.birth_time.slice(0, 5),
    placeLabel: k.place_label,
    lat: k.lat,
    lon: k.lon,
    timezone: k.timezone,
    utcOffsetMinutes: k.utc_offset_minutes,
    createdAt: new Date(k.created_at).toISOString(),
    calc: k.calc,
    report: { access },
  };
}

/** Renders (or reuses) the PDF from the saved calculation. Cached privately per user/report/language. */
export async function getReportPdf(db: Db, storage: ReportStorage, k: KundaliRow, lang: Lang): Promise<Buffer> {
  const subject = { id: k.id, name: k.name, birthDate: k.birth_date, birthTime: k.birth_time.slice(0, 5), placeLabel: k.place_label };
  const hash = sha256Hex(JSON.stringify({ RENDER_VERSION, subject, calc: k.calc, lang })).slice(0, 24);
  const key = `reports/${k.user_id}/${k.id}/${lang}-${hash}.pdf`;
  const cached = await db.query<{ storage_key: string }>(
    'SELECT storage_key FROM report_files WHERE kundali_id = $1 AND lang = $2 AND calc_hash = $3',
    [k.id, lang, hash],
  );
  if (cached.rows[0]) {
    const buf = await storage.get(cached.rows[0].storage_key);
    if (buf) return buf;
  }
  const pdf = await renderKundaliPdf(subject, k.calc, lang);
  await storage.put(key, pdf);
  await db.query(
    `INSERT INTO report_files (kundali_id, lang, calc_hash, storage_key, size_bytes) VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (kundali_id, lang) DO UPDATE SET calc_hash = EXCLUDED.calc_hash, storage_key = EXCLUDED.storage_key,
       size_bytes = EXCLUDED.size_bytes, created_at = now()`,
    [k.id, lang, hash, key, pdf.length],
  );
  return pdf;
}
