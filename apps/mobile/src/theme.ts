export const colors = {
  indigo: '#2B2160',
  indigoDeep: '#1C1545',
  indigoSoft: '#4A3D8F',
  saffron: '#E08A2E',
  saffronSoft: '#FCE9D4',
  cream: '#FBF7F1',
  card: '#FFFFFF',
  ink: '#1F1B3A',
  muted: '#6B6787',
  line: '#E6E0F0',
  success: '#2E7D5B',
  successSoft: '#E3F3EB',
  warning: '#9A6A00',
  warningSoft: '#FFF4D6',
  danger: '#B3261E',
  dangerSoft: '#FCE8E6',
  panel: '#F4F0FA',
};

export const radius = { sm: 8, md: 12, lg: 18, pill: 999 };
export const space = (n: number): number => n * 4;

export const type = {
  display: { fontSize: 26, fontWeight: '700' as const, color: colors.ink },
  title: { fontSize: 20, fontWeight: '700' as const, color: colors.ink },
  heading: { fontSize: 16, fontWeight: '700' as const, color: colors.ink },
  body: { fontSize: 15, color: colors.ink, lineHeight: 21 },
  small: { fontSize: 13, color: colors.muted, lineHeight: 18 },
  label: { fontSize: 12, fontWeight: '600' as const, color: colors.muted, letterSpacing: 0.3 },
};
