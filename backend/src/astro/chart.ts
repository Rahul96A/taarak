import {
  AstroTime,
  Body,
  GeoVector,
  MakeTime,
  RotateVector,
  Rotation_ECL_EQJ,
  Rotation_EQD_ECT,
  Rotation_EQJ_ECT,
  SiderealTime,
  SphereFromVector,
  Vector,
} from 'astronomy-engine';
import { DASHA_LORDS, DASHA_YEARS, PLANET_IDS, type PlanetId } from './names.js';

export const CALC_VERSION = 'taarak-calc/1';

/**
 * Mean Lahiri (Chitrapaksha) ayanamsa at J2000.0 TT: 23°51'25.532".
 * Derived from the Indian Astronomical Ephemeris definition (23°15'00.658" true, 21 Mar 1956)
 * and matching the value used by standard Vedic software. Adding nutation gives the familiar
 * "true" value of about 23°51'11" for 1 Jan 2000.
 */
export const LAHIRI_J2000_DEG = 23 + 51 / 60 + 25.532 / 3600;

const NAK_SPAN = 360 / 27;
const PADA_SPAN = NAK_SPAN / 4;
const DAYS_PER_YEAR = 365.25;

export interface Position {
  lon: number; // sidereal longitude, degrees [0, 360)
  sign: number; // 0 = Mesha
  degInSign: number;
  nakshatra: number; // 0 = Ashwini
  pada: number; // 1..4
}

export interface PlanetPosition extends Position {
  id: PlanetId;
  house: number; // whole-sign house from Lagna, 1..12
  retrograde: boolean;
  speedDegPerDay: number;
  navamsaSign: number;
}

export interface DashaPeriod {
  lord: PlanetId;
  start: string; // ISO date-time UTC
  end: string;
  antar: { lord: PlanetId; start: string; end: string }[];
}

export interface ChartCalc {
  version: typeof CALC_VERSION;
  engine: {
    ephemeris: string;
    ayanamsa: 'lahiri';
    node: 'mean';
    houses: 'whole-sign';
  };
  input: { birthUtc: string; lat: number; lon: number; timezone: string; utcOffsetMinutes: number };
  ayanamsaDeg: number;
  lagna: Position & { navamsaSign: number };
  planets: PlanetPosition[];
  houses: { house: number; sign: number; planets: PlanetId[] }[];
  dasha: { birthLord: PlanetId; balanceYears: number; periods: DashaPeriod[] };
}

export const norm360 = (x: number): number => ((x % 360) + 360) % 360;
const DEG = Math.PI / 180;
const round6 = (x: number): number => Math.round(x * 1e6) / 1e6;

export function describe(lon: number): Position {
  const l = norm360(lon);
  const nak = Math.min(26, Math.floor(l / NAK_SPAN));
  return {
    lon: round6(l),
    sign: Math.floor(l / 30) % 12,
    degInSign: round6(l % 30),
    nakshatra: nak,
    pada: Math.min(4, Math.floor((l - nak * NAK_SPAN) / PADA_SPAN) + 1),
  };
}

export const navamsaSign = (lon: number): number => Math.floor(norm360(lon) / (30 / 9)) % 12;

function eclipticLonOfDate(eqj: Vector, time: AstroTime): number {
  return SphereFromVector(RotateVector(Rotation_EQJ_ECT(time), eqj)).lon;
}

/** True Lahiri ayanamsa of date: where the fixed sidereal origin sits on the true ecliptic of date. */
export function ayanamsa(time: AstroTime): number {
  const l0 = LAHIRI_J2000_DEG * DEG;
  const ecl = new Vector(Math.cos(l0), Math.sin(l0), 0, time);
  const eqj = RotateVector(Rotation_ECL_EQJ(), ecl);
  return norm360(eclipticLonOfDate(eqj, time));
}

/** General precession in longitude since J2000 (IAU 2006), degrees. */
function precessionLongitude(time: AstroTime): number {
  const T = time.tt / 36525;
  return (5028.796195 * T + 1.1054348 * T * T + 0.00007964 * T ** 3) / 3600;
}

/** Mean lunar ascending node (Meeus 47.7), sidereal. */
function meanRahu(time: AstroTime): number {
  const T = time.tt / 36525;
  const omega = 125.0445479 - 1934.1362891 * T + 0.0020754 * T * T + T ** 3 / 467441 - T ** 4 / 60616000;
  return norm360(omega - precessionLongitude(time) - LAHIRI_J2000_DEG);
}

const BODIES: Partial<Record<PlanetId, Body>> = {
  sun: Body.Sun,
  moon: Body.Moon,
  mars: Body.Mars,
  mercury: Body.Mercury,
  jupiter: Body.Jupiter,
  venus: Body.Venus,
  saturn: Body.Saturn,
};

function siderealLon(id: PlanetId, time: AstroTime): number {
  if (id === 'rahu') return meanRahu(time);
  if (id === 'ketu') return norm360(meanRahu(time) + 180);
  const body = BODIES[id];
  if (body === undefined) throw new Error(`unknown body ${id}`);
  const tropical = eclipticLonOfDate(GeoVector(body, time, true), time);
  return norm360(tropical - ayanamsa(time));
}

/** Sidereal ascendant: eastern intersection of the true ecliptic of date with the local horizon. */
export function siderealAscendant(time: AstroTime, latDeg: number, lonDeg: number): number {
  const lst = (SiderealTime(time) * 15 + lonDeg) * DEG;
  const phi = latDeg * DEG;
  const rot = Rotation_EQD_ECT(time);
  const zenith = RotateVector(rot, new Vector(Math.cos(phi) * Math.cos(lst), Math.cos(phi) * Math.sin(lst), Math.sin(phi), time));
  const east = RotateVector(rot, new Vector(-Math.sin(lst), Math.cos(lst), 0, time));
  // Ecliptic pole is +z in ECT; the horizon/ecliptic intersection is pole × zenith.
  let dx = -zenith.y;
  let dy = zenith.x;
  if (dx * east.x + dy * east.y < 0) {
    dx = -dx;
    dy = -dy;
  }
  const tropicalAsc = norm360(Math.atan2(dy, dx) / DEG);
  return norm360(tropicalAsc - ayanamsa(time));
}

function addYears(ms: number, years: number): number {
  return ms + years * DAYS_PER_YEAR * 86400000;
}

export function vimshottari(moonLon: number, birth: Date): ChartCalc['dasha'] {
  const l = norm360(moonLon);
  const nak = Math.min(26, Math.floor(l / NAK_SPAN));
  const fractionElapsed = (l - nak * NAK_SPAN) / NAK_SPAN;
  const firstIdx = nak % 9;
  const firstLord = DASHA_LORDS[firstIdx]!;
  const firstYears = DASHA_YEARS[firstLord];
  let cursor = addYears(birth.getTime(), -fractionElapsed * firstYears);
  const periods: DashaPeriod[] = [];
  for (let i = 0; i < 9; i++) {
    const lord = DASHA_LORDS[(firstIdx + i) % 9]!;
    const years = DASHA_YEARS[lord];
    const start = cursor;
    const end = addYears(start, years);
    const antar: DashaPeriod['antar'] = [];
    let a = start;
    for (let j = 0; j < 9; j++) {
      const sub = DASHA_LORDS[(firstIdx + i + j) % 9]!;
      const aEnd = addYears(a, (years * DASHA_YEARS[sub]) / 120);
      antar.push({ lord: sub, start: new Date(a).toISOString(), end: new Date(aEnd).toISOString() });
      a = aEnd;
    }
    periods.push({ lord, start: new Date(start).toISOString(), end: new Date(end).toISOString(), antar });
    cursor = end;
  }
  return { birthLord: firstLord, balanceYears: round6(firstYears * (1 - fractionElapsed)), periods };
}

export interface ChartInput {
  birthUtc: Date;
  lat: number;
  lon: number;
  timezone: string;
  utcOffsetMinutes: number;
}

export function computeChart(input: ChartInput): ChartCalc {
  const time = MakeTime(input.birthUtc);
  const ascLon = siderealAscendant(time, input.lat, input.lon);
  const lagna = describe(ascLon);
  const hourLater = MakeTime(new Date(input.birthUtc.getTime() + 3600000));
  const hourEarlier = MakeTime(new Date(input.birthUtc.getTime() - 3600000));

  const planets: PlanetPosition[] = PLANET_IDS.map((id) => {
    const lon = siderealLon(id, time);
    let delta = siderealLon(id, hourLater) - siderealLon(id, hourEarlier);
    if (delta > 180) delta -= 360;
    if (delta < -180) delta += 360;
    const speed = delta * 12; // degrees per day
    const pos = describe(lon);
    return {
      id,
      ...pos,
      house: ((pos.sign - lagna.sign + 12) % 12) + 1,
      retrograde: speed < 0,
      speedDegPerDay: round6(speed),
      navamsaSign: navamsaSign(lon),
    };
  });

  const houses = Array.from({ length: 12 }, (_, i) => {
    const sign = (lagna.sign + i) % 12;
    return { house: i + 1, sign, planets: planets.filter((p) => p.sign === sign).map((p) => p.id) };
  });

  const moon = planets.find((p) => p.id === 'moon')!;
  return {
    version: CALC_VERSION,
    engine: { ephemeris: 'astronomy-engine 2.1.19 (VSOP87 / ELP-MPP02 based, MIT)', ayanamsa: 'lahiri', node: 'mean', houses: 'whole-sign' },
    input: {
      birthUtc: input.birthUtc.toISOString(),
      lat: input.lat,
      lon: input.lon,
      timezone: input.timezone,
      utcOffsetMinutes: input.utcOffsetMinutes,
    },
    ayanamsaDeg: round6(ayanamsa(time)),
    lagna: { ...lagna, navamsaSign: navamsaSign(ascLon) },
    planets,
    houses,
    dasha: vimshottari(moon.lon, input.birthUtc),
  };
}
