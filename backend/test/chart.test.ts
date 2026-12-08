import { readFileSync } from 'node:fs';
import { MakeTime } from 'astronomy-engine';
import { describe, expect, it } from 'vitest';
import { ayanamsa, computeChart, describe as describePos, navamsaSign } from '../src/astro/chart.js';
import { resolveBirthTime } from '../src/geo/timezone.js';

/**
 * Reference values were produced once with the Swiss Ephemeris 2.10.03 (Moshier mode, Lahiri,
 * mean node, true positions) on a developer machine, used only as an independent oracle; it is
 * not part of the product (see docs/ACCURACY.md).
 */
interface Ref {
  name: string;
  jd: number;
  lat: number;
  lon: number;
  planets: Record<string, number>;
  asc: number;
}
const refs = JSON.parse(readFileSync(new URL('./fixtures-swiss-reference.json', import.meta.url), 'utf8')) as Ref[];

const angDiff = (a: number, b: number): number => Math.abs(((a - b + 540) % 360) - 180);

describe('chart accuracy against reference charts', () => {
  for (const ref of refs) {
    it(`matches ${ref.name} within 30 arc-seconds (planets) and 1 arc-minute (Lagna)`, () => {
      const utc = new Date((ref.jd - 2440587.5) * 86400000);
      const c = computeChart({ birthUtc: utc, lat: ref.lat, lon: ref.lon, timezone: 'UTC', utcOffsetMinutes: 0 });
      for (const [id, lon] of Object.entries(ref.planets)) {
        const p = c.planets.find((x) => x.id === id)!;
        expect(angDiff(p.lon, lon), `${ref.name} ${id}`).toBeLessThan(30 / 3600);
      }
      const ketu = c.planets.find((x) => x.id === 'ketu')!;
      expect(angDiff(ketu.lon, ref.planets.rahu! + 180)).toBeLessThan(30 / 3600);
      expect(angDiff(c.lagna.lon, ref.asc), `${ref.name} lagna`).toBeLessThan(60 / 3600);
    });
  }

  it('reproduces the published Lahiri ayanamsa for 1 Jan 2000 (23°51\'11")', () => {
    const a = ayanamsa(MakeTime(new Date('2000-01-01T12:00:00Z')));
    expect(Math.abs(a - (23 + 51 / 60 + 11 / 3600)) * 3600).toBeLessThan(3);
  });

  it('public reference: Jawaharlal Nehru (14 Nov 1889, 23:03 LMT, Allahabad) has Karka Lagna and Karka Moon', () => {
    const c = computeChart({ birthUtc: new Date('1889-11-14T17:35:36Z'), lat: 25.4358, lon: 81.8463, timezone: 'LMT', utcOffsetMinutes: 327.4 });
    expect(c.lagna.sign).toBe(3);
    expect(c.planets.find((p) => p.id === 'moon')!.sign).toBe(3);
  });
});

describe('nakshatra, pada, navamsa and dasha arithmetic', () => {
  it('splits the zodiac into 27 nakshatras of 4 padas', () => {
    expect(describePos(0)).toMatchObject({ sign: 0, nakshatra: 0, pada: 1 });
    expect(describePos(3.34)).toMatchObject({ nakshatra: 0, pada: 2 });
    expect(describePos(13.34)).toMatchObject({ nakshatra: 1, pada: 1 });
    expect(describePos(359.99)).toMatchObject({ sign: 11, nakshatra: 26, pada: 4 });
    expect(describePos(-10).lon).toBeCloseTo(350, 6);
  });

  it('computes navamsa signs (Taurus starts from Capricorn, Gemini from Libra)', () => {
    expect(navamsaSign(0)).toBe(0);
    expect(navamsaSign(30.1)).toBe(9);
    expect(navamsaSign(60.1)).toBe(6);
    expect(navamsaSign(359.9)).toBe(11);
  });

  it('builds a 120-year Vimshottari sequence starting from the Moon nakshatra lord', () => {
    const c = computeChart({ birthUtc: new Date('1990-08-15T01:00:00Z'), lat: 28.65195, lon: 77.23149, timezone: 'Asia/Kolkata', utcOffsetMinutes: 330 });
    const moon = c.planets.find((p) => p.id === 'moon')!;
    expect(moon.nakshatra).toBe(3); // Rohini
    expect(c.dasha.birthLord).toBe('moon');
    expect(c.dasha.periods).toHaveLength(9);
    const total = c.dasha.periods.reduce((s, p) => s + (Date.parse(p.end) - Date.parse(p.start)), 0) / (365.25 * 86400000);
    expect(total).toBeCloseTo(120, 6);
    expect(c.dasha.balanceYears).toBeGreaterThan(0);
    expect(c.dasha.balanceYears).toBeLessThan(10);
    expect(Date.parse(c.dasha.periods[0]!.start)).toBeLessThanOrEqual(Date.parse('1990-08-15T01:00:00Z'));
    expect(c.houses[0]!.sign).toBe(c.lagna.sign);
  });
});

describe('historical time zones', () => {
  it('uses IST (+5:30) for modern Indian births', () => {
    const r = resolveBirthTime({ date: '1990-08-15', time: '06:30' }, 'Asia/Kolkata');
    expect(r).toMatchObject({ kind: 'ok', offsetMinutes: 330 });
    if (r.kind === 'ok') expect(r.utc.toISOString()).toBe('1990-08-15T01:00:00.000Z');
  });

  it('applies Second World War time (+6:30) in India, 1942-1945', () => {
    const r = resolveBirthTime({ date: '1943-05-10', time: '10:00' }, 'Asia/Kolkata');
    expect(r).toMatchObject({ kind: 'ok', offsetMinutes: 390 });
    if (r.kind === 'ok') expect(r.utc.toISOString()).toBe('1943-05-10T03:30:00.000Z');
  });

  it('uses pre-1906 local times from the tz database', () => {
    const r = resolveBirthTime({ date: '1900-01-01', time: '12:00' }, 'Asia/Kolkata');
    expect(r.kind).toBe('ok');
    if (r.kind === 'ok') expect(r.offsetMinutes).not.toBe(330);
  });

  it('flags an ambiguous time when clocks go back (New York, Nov 2023)', () => {
    const r = resolveBirthTime({ date: '2023-11-05', time: '01:30' }, 'America/New_York');
    expect(r.kind).toBe('ambiguous');
  });

  it('flags a time skipped when clocks go forward (New York, Mar 2024)', () => {
    expect(resolveBirthTime({ date: '2024-03-10', time: '02:30' }, 'America/New_York').kind).toBe('nonexistent');
  });

  it('rejects impossible dates', () => {
    expect(() => resolveBirthTime({ date: '2023-02-30', time: '10:00' }, 'Asia/Kolkata')).toThrow();
  });
});
