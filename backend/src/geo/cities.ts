import type { Queryable } from '../db/db.js';

export interface City {
  id: number;
  name: string;
  admin1Name: string;
  countryCode: string;
  countryName: string;
  lat: number;
  lon: number;
  timezone: string;
  population: number;
}

/** Lower-case, strip Latin diacritics, collapse spaces. Devanagari passes through unchanged. */
export function normalizeName(s: string): string {
  return s
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ')
    .trim()
    .normalize('NFC');
}

interface CityRow {
  id: number;
  name: string;
  admin1_name: string;
  country_code: string;
  country_name: string;
  lat: number;
  lon: number;
  timezone: string;
  population: number;
}

const toCity = (r: CityRow): City => ({
  id: r.id,
  name: r.name,
  admin1Name: r.admin1_name,
  countryCode: r.country_code,
  countryName: r.country_name,
  lat: r.lat,
  lon: r.lon,
  timezone: r.timezone,
  population: r.population,
});

/** Prefix search over names and Hindi/alternate names. Indian places first, then by population. */
export async function searchCities(db: Queryable, query: string, limit = 15): Promise<City[]> {
  const q = normalizeName(query);
  if (q.length < 2) return [];
  const escaped = q.replace(/[\\%_]/g, (m) => `\\${m}`);
  const r = await db.query<CityRow>(
    `SELECT c.id, c.name, c.admin1_name, c.country_code, c.country_name, c.lat, c.lon, c.timezone, c.population
       FROM cities c
      WHERE c.id IN (SELECT city_id FROM city_names WHERE name_norm LIKE $1 ESCAPE '\\')
      ORDER BY (c.country_code = 'IN') DESC, c.population DESC
      LIMIT $2`,
    [`${escaped}%`, limit],
  );
  return r.rows.map(toCity);
}

export async function getCity(db: Queryable, id: number): Promise<City | null> {
  const r = await db.query<CityRow>(
    'SELECT id, name, admin1_name, country_code, country_name, lat, lon, timezone, population FROM cities WHERE id = $1',
    [id],
  );
  return r.rows[0] ? toCity(r.rows[0]) : null;
}

export function cityLabel(c: City): string {
  return [c.name, c.admin1Name, c.countryName].filter((s) => s.length > 0).join(', ');
}
