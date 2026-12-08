import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import PDFDocument from 'pdfkit';
import type { ChartCalc } from '../astro/chart.js';
import { NAKSHATRA_NAMES, PLANET_ABBR, PLANET_NAMES, RASHI_NAMES, type Lang } from '../astro/names.js';
import { NORTH_LINES, PLANET_AREA, SIGN_LABEL_POS, arrangeLabels, formatDms } from '../astro/layout.js';
import { formatOffset } from '../geo/timezone.js';

export interface ReportSubject {
  id: string;
  name: string;
  birthDate: string; // YYYY-MM-DD
  birthTime: string; // HH:mm
  placeLabel: string;
}

const L = {
  en: {
    title: 'Janma Kundali',
    subtitle: 'Vedic birth chart · Lahiri ayanamsa',
    born: 'Date of birth', time: 'Local time', place: 'Birthplace', coords: 'Coordinates', tz: 'Time zone',
    lagna: 'Lagna (Ascendant)', moonSign: 'Moon Rashi', nakshatra: 'Nakshatra', pada: 'Pada', sunSign: 'Sun Rashi',
    ayanamsa: 'Ayanamsa (Lahiri)', d1: 'Lagna chart (D1)', d9: 'Navamsa chart (D9)',
    planets: 'Planetary positions', planet: 'Graha', sign: 'Rashi', degree: 'Degree', house: 'House', retro: 'R = retrograde',
    dasha: 'Vimshottari Mahadasha', lord: 'Dasha lord', from: 'From', to: 'To', balance: 'Dasha balance at birth',
    antar: 'Antardashas', years: 'years',
    footer: 'Calculated with astronomy-engine (MIT) using true positions, Lahiri ayanamsa, mean nodes and whole-sign houses.',
    disclaimer: 'Astrology is offered for guidance and entertainment. It is not a substitute for medical, legal or financial advice.',
    report: 'Report', page: 'Page',
  },
  hi: {
    title: 'जन्म कुंडली',
    subtitle: 'वैदिक जन्म पत्रिका · लाहिड़ी अयनांश',
    born: 'जन्म तिथि', time: 'स्थानीय समय', place: 'जन्म स्थान', coords: 'अक्षांश / देशांतर', tz: 'समय क्षेत्र',
    lagna: 'लग्न', moonSign: 'चंद्र राशि', nakshatra: 'नक्षत्र', pada: 'चरण', sunSign: 'सूर्य राशि',
    ayanamsa: 'अयनांश (लाहिड़ी)', d1: 'लग्न कुंडली (D1)', d9: 'नवांश कुंडली (D9)',
    planets: 'ग्रह स्थिति', planet: 'ग्रह', sign: 'राशि', degree: 'अंश', house: 'भाव', retro: 'R = वक्री',
    dasha: 'विंशोत्तरी महादशा', lord: 'दशा स्वामी', from: 'आरंभ', to: 'समाप्ति', balance: 'जन्म के समय शेष दशा',
    antar: 'अंतर्दशा', years: 'वर्ष',
    footer: 'गणना: एस्ट्रोनॉमी-इंजन खगोलीय गणित, वास्तविक ग्रह स्थिति, लाहिड़ी अयनांश, मध्यम राहु-केतु एवं संपूर्ण राशि भाव पद्धति।',
    disclaimer: 'ज्योतिष मार्गदर्शन एवं मनोरंजन हेतु है। यह चिकित्सा, कानूनी या वित्तीय सलाह का विकल्प नहीं है।',
    report: 'रिपोर्ट', page: 'पृष्ठ',
  },
} as const;

const COLORS = { ink: '#1F1B3A', muted: '#5E5A7A', accent: '#C8762B', deep: '#2B2160', line: '#B9B3D6', panel: '#F6F2FB' };

function fontsDir(): string {
  let dir = dirname(fileURLToPath(import.meta.url));
  for (let i = 0; i < 6; i++) {
    const c = join(dir, 'assets', 'fonts');
    if (existsSync(join(c, 'NotoSans-Regular.ttf'))) return c;
    dir = dirname(dir);
  }
  throw new Error('fonts not found');
}

const DEVANAGARI_RUN = /([ऀ-ॿ‌‍]+(?:[\s।]+[ऀ-ॿ‌‍]+)*[।]?)/;

type Align = 'left' | 'center' | 'right';
interface TextOpts {
  size?: number;
  bold?: boolean;
  color?: string;
  align?: Align;
}

class Writer {
  constructor(readonly doc: PDFKit.PDFDocument) {}

  private runs(text: string): { text: string; deva: boolean }[] {
    return text
      .split(DEVANAGARI_RUN)
      .filter((s) => s.length > 0)
      .map((s) => ({ text: s, deva: /[ऀ-ॿ]/.test(s) }));
  }

  private font(deva: boolean, bold: boolean): string {
    return `${deva ? 'deva' : 'latin'}-${bold ? 'b' : 'r'}`;
  }

  width(text: string, opts: TextOpts = {}): number {
    const size = opts.size ?? 10;
    return this.runs(text).reduce((w, r) => {
      this.doc.font(this.font(r.deva, opts.bold ?? false)).fontSize(size);
      return w + this.doc.widthOfString(r.text);
    }, 0);
  }

  /** Single-line text that may mix Devanagari and Latin, positioned explicitly (no wrapping). */
  line(text: string, x: number, y: number, opts: TextOpts = {}): void {
    const size = opts.size ?? 10;
    const total = this.width(text, opts);
    let cx = opts.align === 'center' ? x - total / 2 : opts.align === 'right' ? x - total : x;
    // pdfkit positions by the font's ascender; align runs from different fonts on one baseline.
    const ascender = (deva: boolean): number => {
      this.doc.font(this.font(deva, opts.bold ?? false)).fontSize(size);
      return ((this.doc as unknown as { _font: { ascender: number } })._font.ascender / 1000) * size;
    };
    const baseline = y + ascender(false);
    for (const r of this.runs(text)) {
      const dy = baseline - ascender(r.deva);
      this.doc.font(this.font(r.deva, opts.bold ?? false)).fontSize(size).fillColor(opts.color ?? COLORS.ink);
      this.doc.text(r.text, cx, dy, { lineBreak: false });
      cx += this.doc.widthOfString(r.text);
    }
  }

  /** Wrapped paragraph in a single script. */
  para(text: string, x: number, y: number, width: number, opts: TextOpts = {}): void {
    const deva = /[ऀ-ॿ]/.test(text);
    this.doc
      .font(this.font(deva, opts.bold ?? false))
      .fontSize(opts.size ?? 8)
      .fillColor(opts.color ?? COLORS.muted)
      .text(text, x, y, { width, align: opts.align ?? 'left' });
  }
}

function drawStar(doc: PDFKit.PDFDocument, cx: number, cy: number, r: number, color: string): void {
  const pts: [number, number][] = [];
  for (let i = 0; i < 16; i++) {
    const a = (Math.PI / 8) * i - Math.PI / 2;
    const rr = i % 2 === 0 ? r : r * 0.38;
    pts.push([cx + rr * Math.cos(a), cy + rr * Math.sin(a)]);
  }
  doc.polygon(...pts).fill(color);
}

function drawNorthChart(w: Writer, x: number, y: number, size: number, ascSign: number, placements: Map<number, string[]>, lang: Lang, title: string): void {
  const doc = w.doc;
  w.line(title, x + size / 2, y - 16, { size: 10, bold: true, align: 'center', color: COLORS.deep });
  doc.rect(x, y, size, size).fill(COLORS.panel);
  doc.lineWidth(1).strokeColor(COLORS.deep).rect(x, y, size, size).stroke();
  for (const [x1, y1, x2, y2] of NORTH_LINES) {
    doc.moveTo(x + x1 * size, y + y1 * size).lineTo(x + x2 * size, y + y2 * size).stroke();
  }
  for (let h = 0; h < 12; h++) {
    const sign = (ascSign + h) % 12;
    const [sx, sy] = SIGN_LABEL_POS[h]!;
    w.line(String(sign + 1), x + sx * size, y + sy * size - 4, { size: 8, color: COLORS.accent, align: 'center', bold: true });
    const labels = placements.get(sign) ?? [];
    const area = PLANET_AREA[h]!;
    const rows = arrangeLabels(labels, area.narrow);
    const lh = lang === 'hi' ? 11 : 10;
    const top = y + area.y * size - (rows.length * lh) / 2;
    rows.forEach((row, i) => {
      w.line(row.join(' '), x + area.x * size, top + i * lh, { size: 8.5, align: 'center', color: COLORS.ink, bold: true });
    });
  }
}

export async function renderKundaliPdf(subject: ReportSubject, calc: ChartCalc, lang: Lang): Promise<Buffer> {
  const t = L[lang];
  const doc = new PDFDocument({
    size: 'A4',
    margin: 40,
    info: { Title: `${t.title} - ${subject.name}`, Author: 'Taarak', Creator: 'Taarak', CreationDate: new Date(calc.input.birthUtc) },
  });
  const fd = fontsDir();
  doc.registerFont('latin-r', join(fd, 'NotoSans-Regular.ttf'));
  doc.registerFont('latin-b', join(fd, 'NotoSans-Bold.ttf'));
  doc.registerFont('deva-r', join(fd, 'NotoSansDevanagari-Regular.ttf'));
  doc.registerFont('deva-b', join(fd, 'NotoSansDevanagari-Bold.ttf'));
  const chunks: Buffer[] = [];
  doc.on('data', (c: Buffer) => chunks.push(c));
  const done = new Promise<Buffer>((resolve, reject) => {
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
  });
  const w = new Writer(doc);
  const W = doc.page.width;
  const H = doc.page.height;
  const rashi = (s: number): string => RASHI_NAMES[lang][s]!;
  const nak = (n: number): string => NAKSHATRA_NAMES[lang][n]!;
  const pname = (id: keyof typeof PLANET_NAMES): string => PLANET_NAMES[id][lang];
  const moon = calc.planets.find((p) => p.id === 'moon')!;
  const sun = calc.planets.find((p) => p.id === 'sun')!;
  let pageNo = 1;

  const footer = (): void => {
    // Footer sits inside the bottom margin; stop pdfkit from paginating it.
    doc.page.margins.bottom = 0;
    doc.moveTo(40, H - 62).lineTo(W - 40, H - 62).lineWidth(0.5).strokeColor(COLORS.line).stroke();
    w.para(t.footer, 40, H - 56, W - 80, { size: 7 });
    w.para(t.disclaimer, 40, H - 44, W - 80, { size: 7 });
    w.line(`${t.report} ${subject.id.slice(0, 8).toUpperCase()} · ${t.page} ${pageNo}`, W - 40, H - 30, { size: 7, align: 'right', color: COLORS.muted });
  };

  // Header band
  doc.rect(0, 0, W, 92).fill(COLORS.deep);
  drawStar(doc, 62, 46, 22, COLORS.accent);
  w.line('Taarak', 92, 26, { size: 20, bold: true, color: '#FFFFFF' });
  w.line(t.subtitle, 92, 54, { size: 9, color: '#D9D3F2' });
  w.line(t.title, W - 40, 26, { size: 20, bold: true, color: '#FFFFFF', align: 'right' });
  w.line(subject.name, W - 40, 56, { size: 11, color: '#F3D9BE', align: 'right' });

  // Birth details
  let y = 112;
  const details: [string, string][] = [
    [t.born, subject.birthDate.split('-').reverse().join('-')],
    [t.time, subject.birthTime],
    [t.place, subject.placeLabel],
    [t.coords, `${Math.abs(calc.input.lat).toFixed(4)}° ${calc.input.lat >= 0 ? 'N' : 'S'}, ${Math.abs(calc.input.lon).toFixed(4)}° ${calc.input.lon >= 0 ? 'E' : 'W'}`],
    [t.tz, `${calc.input.timezone} (${formatOffset(calc.input.utcOffsetMinutes)})`],
    [t.ayanamsa, formatDms(calc.ayanamsaDeg)],
  ];
  details.forEach(([k, v], i) => {
    const col = i % 2;
    const row = Math.floor(i / 2);
    const x = 40 + col * ((W - 80) / 2);
    w.line(k, x, y + row * 30, { size: 8, color: COLORS.muted });
    w.line(v.length > 48 ? `${v.slice(0, 47)}…` : v, x, y + row * 30 + 11, { size: 10.5, bold: true });
  });

  // Key facts
  y = 212;
  const facts: [string, string][] = [
    [t.lagna, `${rashi(calc.lagna.sign)} ${formatDms(calc.lagna.degInSign)}`],
    [t.moonSign, rashi(moon.sign)],
    [t.nakshatra, `${nak(moon.nakshatra)} · ${t.pada} ${moon.pada}`],
    [t.sunSign, rashi(sun.sign)],
  ];
  const fw = (W - 80 - 3 * 8) / 4;
  facts.forEach(([k, v], i) => {
    const x = 40 + i * (fw + 8);
    doc.roundedRect(x, y, fw, 52, 6).fill(COLORS.panel);
    doc.rect(x, y, 3, 52).fill(COLORS.accent);
    w.line(k, x + 10, y + 9, { size: 8, color: COLORS.muted });
    w.line(v, x + 10, y + 25, { size: lang === 'hi' ? 10.5 : 9.5, bold: true });
  });

  // Charts
  const placeD1 = new Map<number, string[]>();
  const placeD9 = new Map<number, string[]>();
  const abbr = (id: keyof typeof PLANET_ABBR): string => PLANET_ABBR[id][lang];
  for (const p of calc.planets) {
    placeD1.set(p.sign, [...(placeD1.get(p.sign) ?? []), `${abbr(p.id)}${p.retrograde && p.id !== 'rahu' && p.id !== 'ketu' ? '(R)' : ''}`]);
    placeD9.set(p.navamsaSign, [...(placeD9.get(p.navamsaSign) ?? []), abbr(p.id)]);
  }
  const cs = (W - 80 - 30) / 2;
  drawNorthChart(w, 40, 310, cs, calc.lagna.sign, placeD1, lang, t.d1);
  drawNorthChart(w, 40 + cs + 30, 310, cs, calc.lagna.navamsaSign, placeD9, lang, t.d9);
  footer();

  // Page 2: planets + dasha
  doc.addPage();
  pageNo = 2;
  y = 48;
  w.line(t.planets, 40, y, { size: 14, bold: true, color: COLORS.deep });
  y += 26;
  const cols = [40, 140, 270, 350, 470, 520];
  const head = [t.planet, t.sign, t.degree, t.nakshatra, t.pada, t.house];
  doc.rect(40, y - 4, W - 80, 20).fill(COLORS.deep);
  head.forEach((h, i) => w.line(h, cols[i]! + 4, y, { size: 8.5, bold: true, color: '#FFFFFF' }));
  y += 20;
  const rows: { name: string; sign: number; deg: number; nak: number; pada: number; house: number }[] = [
    { name: pname('lagna'), sign: calc.lagna.sign, deg: calc.lagna.degInSign, nak: calc.lagna.nakshatra, pada: calc.lagna.pada, house: 1 },
    ...calc.planets.map((p) => ({
      name: `${pname(p.id)}${p.retrograde && p.id !== 'rahu' && p.id !== 'ketu' ? ' (R)' : ''}`,
      sign: p.sign, deg: p.degInSign, nak: p.nakshatra, pada: p.pada, house: p.house,
    })),
  ];
  rows.forEach((r, i) => {
    if (i % 2 === 0) doc.rect(40, y - 4, W - 80, 19).fill(COLORS.panel);
    const cells = [r.name, rashi(r.sign), formatDms(r.deg), nak(r.nak), String(r.pada), String(r.house)];
    cells.forEach((c, j) => w.line(c, cols[j]! + 4, y, { size: 9 }));
    y += 19;
  });
  w.line(t.retro, 40, y + 4, { size: 7.5, color: COLORS.muted });

  y += 30;
  w.line(t.dasha, 40, y, { size: 14, bold: true, color: COLORS.deep });
  y += 20;
  w.line(`${t.balance}: ${pname(calc.dasha.birthLord)} ${calc.dasha.balanceYears.toFixed(2)} ${t.years}`, 40, y, { size: 9, color: COLORS.muted });
  y += 20;
  const dcols = [40, 170, 300, 430];
  doc.rect(40, y - 4, W - 80, 20).fill(COLORS.deep);
  [t.lord, t.from, t.to, t.antar].forEach((h, i) => w.line(h, dcols[i]! + 4, y, { size: 8.5, bold: true, color: '#FFFFFF' }));
  y += 20;
  const fmt = (iso: string): string => iso.slice(0, 10).split('-').reverse().join('-');
  calc.dasha.periods.forEach((p, i) => {
    if (i % 2 === 0) doc.rect(40, y - 4, W - 80, 19).fill(COLORS.panel);
    w.line(pname(p.lord), dcols[0]! + 4, y, { size: 9, bold: true });
    w.line(fmt(p.start), dcols[1]! + 4, y, { size: 9 });
    w.line(fmt(p.end), dcols[2]! + 4, y, { size: 9 });
    w.line(p.antar.slice(0, 9).map((a) => abbr(a.lord)).join(' '), dcols[3]! + 4, y, { size: 8, color: COLORS.muted });
    y += 19;
  });
  footer();
  doc.end();
  return done;
}
