/**
 * North Indian (diamond) chart geometry, normalised to a unit square.
 * The mobile app keeps an identical copy (apps/mobile/src/chart/layout.ts) so the
 * on-screen chart and the PDF chart are drawn from the same calculation the same way.
 */
export const NORTH_LINES: readonly [number, number, number, number][] = [
  [0, 0, 1, 1],
  [1, 0, 0, 1],
  [0.5, 0, 1, 0.5],
  [1, 0.5, 0.5, 1],
  [0.5, 1, 0, 0.5],
  [0, 0.5, 0.5, 0],
];

/** Where the sign number of house n (index n-1) is printed. */
export const SIGN_LABEL_POS: readonly [number, number][] = [
  [0.5, 0.4], [0.25, 0.18], [0.18, 0.25], [0.4, 0.5], [0.18, 0.75], [0.25, 0.82],
  [0.5, 0.6], [0.75, 0.82], [0.82, 0.75], [0.6, 0.5], [0.82, 0.25], [0.75, 0.18],
];

/** Centre of the area where planets of house n are listed, and whether that area is narrow. */
export const PLANET_AREA: readonly { x: number; y: number; narrow: 'none' | 'horizontal' | 'vertical' }[] = [
  { x: 0.5, y: 0.22, narrow: 'none' },
  { x: 0.25, y: 0.075, narrow: 'horizontal' },
  { x: 0.085, y: 0.25, narrow: 'vertical' },
  { x: 0.22, y: 0.5, narrow: 'none' },
  { x: 0.085, y: 0.75, narrow: 'vertical' },
  { x: 0.25, y: 0.925, narrow: 'horizontal' },
  { x: 0.5, y: 0.78, narrow: 'none' },
  { x: 0.75, y: 0.925, narrow: 'horizontal' },
  { x: 0.915, y: 0.75, narrow: 'vertical' },
  { x: 0.78, y: 0.5, narrow: 'none' },
  { x: 0.915, y: 0.25, narrow: 'vertical' },
  { x: 0.75, y: 0.075, narrow: 'horizontal' },
];

/** Splits labels into rows that fit the house area. */
export function arrangeLabels(labels: string[], narrow: 'none' | 'horizontal' | 'vertical'): string[][] {
  const perRow = narrow === 'vertical' ? 1 : narrow === 'horizontal' ? 3 : 2;
  const rows: string[][] = [];
  for (let i = 0; i < labels.length; i += perRow) rows.push(labels.slice(i, i + perRow));
  return rows;
}

export function formatDms(deg: number): string {
  const totalSec = Math.round(deg * 3600);
  const d = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  return `${d}°${String(m).padStart(2, '0')}'${String(s).padStart(2, '0')}"`;
}
