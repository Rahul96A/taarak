/**
 * Imports the GeoNames gazetteer (CC BY 4.0, https://www.geonames.org) into the cities tables.
 *
 *   DATABASE_URL=postgres://... npx tsx scripts/import-geonames.ts [--dir <folder with cities1000.zip, admin1CodesASCII.txt, countryInfo.txt>]
 *
 * Without --dir the three files are downloaded from download.geonames.org into a temporary folder.
 * Each city row carries its IANA time zone, which the API uses for historical offsets.
 */
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { inflateRawSync } from 'node:zlib';
import { openDb } from '../src/db/db.js';
import { migrate } from '../src/db/migrate.js';
import { normalizeName } from '../src/geo/cities.js';

const BASE = 'https://download.geonames.org/export/dump';
const FILES = ['cities1000.zip', 'admin1CodesASCII.txt', 'countryInfo.txt'];

async function fetchTo(dir: string, name: string): Promise<void> {
  const res = await fetch(`${BASE}/${name}`);
  if (!res.ok) throw new Error(`download ${name}: ${res.status}`);
  writeFileSync(join(dir, name), Buffer.from(await res.arrayBuffer()));
}

/** Minimal ZIP reader (stored/deflate) for a single member. */
function unzipMember(zip: Buffer, member: string): Buffer {
  const eocd = zip.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  if (eocd < 0) throw new Error('not a zip');
  const count = zip.readUInt16LE(eocd + 10);
  let p = zip.readUInt32LE(eocd + 16);
  for (let i = 0; i < count; i++) {
    const method = zip.readUInt16LE(p + 10);
    const compSize = zip.readUInt32LE(p + 20);
    const nameLen = zip.readUInt16LE(p + 28);
    const extraLen = zip.readUInt16LE(p + 30);
    const commentLen = zip.readUInt16LE(p + 32);
    const localOff = zip.readUInt32LE(p + 42);
    const name = zip.subarray(p + 46, p + 46 + nameLen).toString('utf8');
    if (name === member) {
      const lNameLen = zip.readUInt16LE(localOff + 26);
      const lExtraLen = zip.readUInt16LE(localOff + 28);
      const start = localOff + 30 + lNameLen + lExtraLen;
      const data = zip.subarray(start, start + compSize);
      return method === 0 ? data : inflateRawSync(data);
    }
    p += 46 + nameLen + extraLen + commentLen;
  }
  throw new Error(`${member} not in zip`);
}

const DEVANAGARI = /[ऀ-ॿ]/;

async function main(): Promise<void> {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL is required');
  const dirArg = process.argv.indexOf('--dir');
  let dir = dirArg > 0 ? process.argv[dirArg + 1]! : '';
  if (!dir) {
    dir = mkdtempSync(join(tmpdir(), 'geonames-'));
    for (const f of FILES) await fetchTo(dir, f);
  }
  for (const f of FILES) if (!existsSync(join(dir, f))) throw new Error(`missing ${f}`);

  const countries = new Map<string, string>();
  for (const line of readFileSync(join(dir, 'countryInfo.txt'), 'utf8').split('\n')) {
    if (!line || line.startsWith('#')) continue;
    const c = line.split('\t');
    countries.set(c[0]!, c[4]!);
  }
  const admin1 = new Map<string, string>();
  for (const line of readFileSync(join(dir, 'admin1CodesASCII.txt'), 'utf8').split('\n')) {
    const c = line.split('\t');
    if (c.length > 2) admin1.set(c[0]!, c[2]!);
  }
  const text = unzipMember(readFileSync(join(dir, 'cities1000.zip')), 'cities1000.txt').toString('utf8');

  const db = await openDb(url);
  await migrate(db);
  await db.query('DELETE FROM city_names');
  await db.query('DELETE FROM cities WHERE id NOT IN (SELECT city_id FROM kundalis WHERE city_id IS NOT NULL)');

  let cityBatch: unknown[][] = [];
  let nameBatch: [number, string][] = [];
  let total = 0;
  const flush = async (): Promise<void> => {
    if (cityBatch.length) {
      const params: unknown[] = [];
      const rows = cityBatch.map((r) => `(${r.map((v) => { params.push(v); return `$${params.length}`; }).join(',')})`);
      await db.query(
        `INSERT INTO cities (id, name, ascii_name, admin1_name, country_code, country_name, lat, lon, timezone, population)
         VALUES ${rows.join(',')}
         ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, ascii_name = EXCLUDED.ascii_name, admin1_name = EXCLUDED.admin1_name,
           country_name = EXCLUDED.country_name, lat = EXCLUDED.lat, lon = EXCLUDED.lon, timezone = EXCLUDED.timezone, population = EXCLUDED.population`,
        params,
      );
      cityBatch = [];
    }
    if (nameBatch.length) {
      const params: unknown[] = [];
      const rows = nameBatch.map(([id, n]) => { params.push(id, n); return `($${params.length - 1},$${params.length})`; });
      await db.query(`INSERT INTO city_names (city_id, name_norm) VALUES ${rows.join(',')} ON CONFLICT DO NOTHING`, params);
      nameBatch = [];
    }
  };

  for (const line of text.split('\n')) {
    const c = line.split('\t');
    if (c.length < 19) continue;
    const [id, name, ascii, alts, lat, lon] = c;
    const cc = c[8]!;
    const tz = c[17]!;
    if (!tz) continue;
    const gid = Number(id);
    cityBatch.push([gid, name, ascii, admin1.get(`${cc}.${c[10]}`) ?? '', cc, countries.get(cc) ?? cc, Number(lat), Number(lon), tz, Number(c[14]) || 0]);
    const names = new Set<string>([normalizeName(name!), normalizeName(ascii!)]);
    for (const alt of (alts ?? '').split(',')) {
      if (!alt || alt.length > 60 || alt.includes('http')) continue;
      if (cc === 'IN' || DEVANAGARI.test(alt)) names.add(normalizeName(alt));
    }
    for (const n of names) if (n.length >= 2) nameBatch.push([gid, n]);
    total++;
    if (cityBatch.length >= 400 || nameBatch.length >= 2000) await flush();
  }
  await flush();
  await db.close();
  console.log(`Imported ${total} places from GeoNames`);
}

await main();
