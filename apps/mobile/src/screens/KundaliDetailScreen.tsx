import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, Modal, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { api } from '../api/client';
import type { Kundali } from '../api/types';
import { NAKSHATRA_NAMES, PLANET_ABBR, PLANET_NAMES, RASHI_NAMES } from '../astro/names';
import { useAuth } from '../auth/Auth';
import { billing, buyReport, type BuyOutcome } from '../billing/billing';
import { NorthChart } from '../chart/NorthChart';
import { formatDms } from '../chart/layout';
import { Banner, Button, Card, Chip, Loading, Row, Screen, SectionTitle } from '../components/ui';
import { downloadReport, openReport, saveReport, shareReport } from '../files/pdf';
import { useI18n } from '../i18n/I18n';
import type { ScreenProps } from '../navigation';
import { colors, radius, space, type } from '../theme';
import { errorText } from './errors';

type Lang = 'en' | 'hi';

export function KundaliDetailScreen({ route, navigation }: ScreenProps<'KundaliDetail'>): React.JSX.Element {
  const { id } = route.params;
  const { t, lang } = useI18n();
  const { purchasesVersion, recover } = useAuth();
  const { width } = useWindowDimensions();
  const [k, setK] = useState<Kundali | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [chart, setChart] = useState<'d1' | 'd9'>('d1');

  const load = useCallback(async () => {
    try {
      setK(await api.getKundali(id));
      setError(null);
    } catch (e) {
      setError(errorText(e, t));
    }
  }, [id, t]);

  useEffect(() => {
    void load();
  }, [load, purchasesVersion]);

  if (!k) return error ? <Screen><Banner tone="danger" text={error} /><Button title={t('retry')} onPress={load} /></Screen> : <Loading />;

  const c = k.calc;
  const moon = c.planets.find((p) => p.id === 'moon')!;
  const sun = c.planets.find((p) => p.id === 'sun')!;
  const placements = new Map<number, string[]>();
  for (const p of c.planets) {
    const sign = chart === 'd1' ? p.sign : p.navamsaSign;
    const label = `${PLANET_ABBR[p.id][lang]}${chart === 'd1' && p.retrograde && p.id !== 'rahu' && p.id !== 'ketu' ? '(R)' : ''}`;
    placements.set(sign, [...(placements.get(sign) ?? []), label]);
  }
  const now = Date.now();

  const confirmDelete = () =>
    Alert.alert(t('deleteKundali'), t('deleteKundaliBody'), [
      { text: t('cancel'), style: 'cancel' },
      { text: t('delete'), style: 'destructive', onPress: async () => { await api.deleteKundali(k.id); navigation.goBack(); } },
    ]);

  return (
    <Screen>
      <Text style={type.title} testID="kundali-name">{k.name}</Text>
      <Text style={type.small}>
        {k.birthDate.split('-').reverse().join('/')} · {k.birthTime} · {k.placeLabel}
      </Text>

      <View style={styles.facts}>
        <Fact label={t('lagna')} value={RASHI_NAMES[lang][c.lagna.sign]!} sub={formatDms(c.lagna.degInSign)} testID="fact-lagna" />
        <Fact label={t('moonSign')} value={RASHI_NAMES[lang][moon.sign]!} testID="fact-moon" />
        <Fact label={t('nakshatra')} value={NAKSHATRA_NAMES[lang][moon.nakshatra]!} sub={`${t('pada')} ${moon.pada}`} testID="fact-nakshatra" />
        <Fact label={t('sunSign')} value={RASHI_NAMES[lang][sun.sign]!} />
      </View>

      <Row style={{ marginTop: space(3) }}>
        <Chip label={t('d1')} selected={chart === 'd1'} onPress={() => setChart('d1')} />
        <Chip label={t('d9')} selected={chart === 'd9'} onPress={() => setChart('d9')} />
      </Row>
      <View style={{ alignItems: 'center' }}>
        <NorthChart size={Math.min(width - space(8), 420)} ascSign={chart === 'd1' ? c.lagna.sign : c.lagna.navamsaSign} placements={placements} testID="chart" />
      </View>
      <Text style={[type.small, { marginTop: space(2) }]}>
        {t('ayanamsa')}: {formatDms(c.ayanamsaDeg)} · {k.timezone} (UTC{k.utcOffsetMinutes >= 0 ? '+' : '−'}
        {Math.floor(Math.abs(k.utcOffsetMinutes) / 60)}:{String(Math.round(Math.abs(k.utcOffsetMinutes) % 60)).padStart(2, '0')})
      </Text>

      <ExportPanel kundali={k} onChanged={load} recover={recover} />

      <SectionTitle>{t('planets')}</SectionTitle>
      <Card style={{ padding: 0, overflow: 'hidden' }}>
        <View style={[styles.tr, styles.th]}>
          {[t('planet'), t('sign'), t('degree'), t('nakshatra'), t('house')].map((h, i) => (
            <Text key={h} style={[styles.thText, { flex: COLS[i] }]}>{h}</Text>
          ))}
        </View>
        {[
          { key: 'lagna', name: PLANET_NAMES.lagna[lang], sign: c.lagna.sign, deg: c.lagna.degInSign, nak: c.lagna.nakshatra, pada: c.lagna.pada, house: 1, r: false },
          ...c.planets.map((p) => ({ key: p.id, name: PLANET_NAMES[p.id][lang], sign: p.sign, deg: p.degInSign, nak: p.nakshatra, pada: p.pada, house: p.house, r: p.retrograde && p.id !== 'rahu' && p.id !== 'ketu' })),
        ].map((r, i) => (
          <View key={r.key} style={[styles.tr, i % 2 === 1 && { backgroundColor: colors.panel }]}>
            <Text style={[styles.td, { flex: COLS[0], fontWeight: '700' }]}>{r.name}{r.r ? ' (R)' : ''}</Text>
            <Text style={[styles.td, { flex: COLS[1] }]}>{RASHI_NAMES[lang][r.sign]!.split(' (')[0]}</Text>
            <Text style={[styles.td, { flex: COLS[2] }]}>{formatDms(r.deg)}</Text>
            <Text style={[styles.td, { flex: COLS[3] }]}>{NAKSHATRA_NAMES[lang][r.nak]} {r.pada}</Text>
            <Text style={[styles.td, { flex: COLS[4], textAlign: 'center' }]}>{r.house}</Text>
          </View>
        ))}
      </Card>
      <Text style={type.small}>{t('retrograde')}</Text>

      <SectionTitle>{t('dasha')}</SectionTitle>
      <Text style={[type.small, { marginBottom: space(2) }]}>
        {t('dashaBalance')}: {PLANET_NAMES[c.dasha.birthLord][lang]} {c.dasha.balanceYears.toFixed(2)} {t('years')}
      </Text>
      <Card style={{ padding: 0, overflow: 'hidden' }}>
        {c.dasha.periods.map((p, i) => {
          const isNow = Date.parse(p.start) <= now && now < Date.parse(p.end);
          return (
            <View key={p.start} style={[styles.tr, i % 2 === 1 && { backgroundColor: colors.panel }, isNow && { backgroundColor: colors.saffronSoft }]}>
              <Text style={[styles.td, { flex: 1.2, fontWeight: '700' }]}>{PLANET_NAMES[p.lord][lang]}{isNow ? ` · ${t('current')}` : ''}</Text>
              <Text style={[styles.td, { flex: 1 }]}>{p.start.slice(0, 10).split('-').reverse().join('/')}</Text>
              <Text style={[styles.td, { flex: 1 }]}>{p.end.slice(0, 10).split('-').reverse().join('/')}</Text>
            </View>
          );
        })}
      </Card>

      <Button title={t('deleteKundali')} variant="ghost" onPress={confirmDelete} />
    </Screen>
  );
}

const COLS = [1.25, 1.1, 1.1, 1.5, 0.6];

function Fact({ label, value, sub, testID }: { label: string; value: string; sub?: string; testID?: string }): React.JSX.Element {
  return (
    <View style={styles.fact} testID={testID}>
      <Text style={type.label}>{label}</Text>
      <Text style={[type.heading, { marginTop: 2 }]}>{value}</Text>
      {sub ? <Text style={type.small}>{sub}</Text> : null}
    </View>
  );
}

function ExportPanel({ kundali, onChanged, recover }: { kundali: Kundali; onChanged(): Promise<void>; recover(): Promise<void> }): React.JSX.Element {
  const { t, lang: uiLang } = useI18n();
  const [sheet, setSheet] = useState(false);
  const [price, setPrice] = useState<string | null | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ tone: 'info' | 'success' | 'warning' | 'danger'; text: string } | null>(null);
  const [pdfLang, setPdfLang] = useState<Lang>(uiLang);
  const [file, setFile] = useState<string | null>(null);
  const [downloading, setDownloading] = useState(false);
  const busyRef = useRef(false);
  const access = kundali.report.access;

  useEffect(() => setFile(null), [pdfLang]);

  // Show the price returned by Play on the locked card as well as in the sheet.
  const [cardPrice, setCardPrice] = useState<string | null>(null);
  useEffect(() => {
    if (access !== 'locked') return;
    let live = true;
    void billing().getPrice('kundali_pdf_export').then((p) => { if (live) setCardPrice(p); });
    return () => { live = false; };
  }, [access]);

  const openSheet = async () => {
    setNotice(null);
    setSheet(true);
    setPrice(undefined);
    setPrice(await billing().getPrice('kundali_pdf_export'));
  };

  const buy = async () => {
    if (busyRef.current) return; // ignore repeated taps
    busyRef.current = true;
    setBusy(true);
    let outcome: BuyOutcome = 'error';
    try {
      outcome = await buyReport(kundali.id);
    } catch {
      outcome = 'error';
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
    setSheet(false);
    const messages: Record<BuyOutcome, { tone: 'info' | 'success' | 'warning' | 'danger'; text: string }> = {
      unlocked: { tone: 'success', text: t('unlocked') },
      pending: { tone: 'warning', text: t('pendingBody') },
      canceled: { tone: 'info', text: t('canceled') },
      refunded: { tone: 'warning', text: t('refunded') },
      unavailable: { tone: 'danger', text: t('priceUnavailable') },
      error: { tone: 'danger', text: t('purchaseError') },
    };
    setNotice(messages[outcome]);
    await onChanged();
  };

  const download = async (force = false): Promise<string | null> => {
    setDownloading(true);
    setNotice(null);
    try {
      const path = await downloadReport(kundali.id, pdfLang, force);
      setFile(path);
      return path;
    } catch {
      setNotice({ tone: 'danger', text: t('downloadFailed') });
      return null;
    } finally {
      setDownloading(false);
    }
  };

  const fileTitle = `Taarak-Kundali-${kundali.name.replace(/[^\p{L}\p{N}]+/gu, '-')}-${pdfLang}.pdf`;

  return (
    <Card style={styles.export}>
      <Text style={[type.heading, { color: '#fff' }]}>{t('exportTitle')}</Text>
      {billing().mode === 'fake' ? <Text style={styles.testBadge}>{t('testBilling')}</Text> : null}
      {access === 'unlocked' ? (
        <>
          <Text style={[type.small, { color: '#E3DDF7', marginTop: space(1) }]}>✓ {t('unlocked')}</Text>
          <Text style={[type.label, { color: '#E3DDF7', marginTop: space(3) }]}>{t('pdfLanguage')}</Text>
          <Row style={{ marginTop: space(1.5) }}>
            <Chip label="English" selected={pdfLang === 'en'} onPress={() => setPdfLang('en')} testID="pdf-en" onDark />
            <Chip label="हिंदी" selected={pdfLang === 'hi'} onPress={() => setPdfLang('hi')} testID="pdf-hi" onDark />
          </Row>
          <Button
            title={t('downloadPdf')}
            variant="secondary"
            loading={downloading}
            testID="download-pdf"
            onPress={async () => {
              const path = file ?? (await download(true));
              if (path) {
                try {
                  await saveReport(path, fileTitle);
                  setNotice({ tone: 'success', text: t('savedToDownloads') });
                } catch {
                  await openReport(path).catch(() => undefined);
                }
              }
            }}
          />
          <Button
            title={t('sharePdf')}
            variant="secondary"
            disabled={downloading}
            testID="share-pdf"
            onPress={async () => {
              const path = file ?? (await download(false));
              if (path) await shareReport(path, fileTitle).catch(() => undefined);
            }}
          />
          {file ? <Button title={t('openPdf')} variant="ghost" onPress={() => openReport(file)} style={{ backgroundColor: '#fff' }} /> : null}
        </>
      ) : access === 'pending' ? (
        <>
          <Banner tone="warning" text={`${t('pendingTitle')}: ${t('pendingBody')}`} />
          <Button title={t('checkAgain')} variant="secondary" onPress={async () => { await recover(); await onChanged(); }} testID="check-again" />
        </>
      ) : (
        <>
          <Text style={[type.small, { color: '#E3DDF7', marginTop: space(1) }]}>{t('exportBody').split('. ')[0]}.</Text>
          <Button title={cardPrice ? `${t('exportPdf')} · ${cardPrice}` : t('exportPdf')} variant="secondary" onPress={openSheet} testID="export-pdf" />
        </>
      )}
      {notice ? <Banner tone={notice.tone} text={notice.text} /> : null}
      {notice?.text === t('downloadFailed') ? <Button title={t('retry')} variant="secondary" onPress={() => download(true)} testID="retry-download" /> : null}

      <Modal visible={sheet} transparent animationType="slide" onRequestClose={() => { if (!busy) setSheet(false); }}>
        <View style={styles.backdrop}>
          <View style={styles.sheet} testID="export-sheet">
            <Text style={type.title}>{t('exportTitle')}</Text>
            <Text style={[type.body, { marginTop: space(3) }]}>{t('exportBody')}</Text>
            <View style={styles.priceBox}>
              <Text style={type.label}>{t('priceFromPlay')}</Text>
              <Text style={styles.price} testID="price">{price === undefined ? '…' : price ?? '—'}</Text>
            </View>
            {price === null ? <Banner tone="warning" text={t('priceUnavailable')} /> : null}
            {busy ? <Text style={[type.small, { textAlign: 'center' }]}>{t('processing')}</Text> : null}
            <Button title={price ? t('buyFor', { price }) : t('exportPdf')} onPress={buy} disabled={!price} loading={busy} testID="buy" />
            <Button title={t('cancel')} variant="ghost" onPress={() => setSheet(false)} disabled={busy} />
          </View>
        </View>
      </Modal>
    </Card>
  );
}

const styles = StyleSheet.create({
  facts: { flexDirection: 'row', flexWrap: 'wrap', marginTop: space(4), gap: space(2) },
  fact: { width: '48.5%', backgroundColor: '#fff', borderRadius: radius.md, padding: space(3), borderLeftWidth: 3, borderLeftColor: colors.saffron, borderWidth: 1, borderColor: colors.line },
  tr: { flexDirection: 'row', paddingVertical: space(2.5), paddingHorizontal: space(2) },
  th: { backgroundColor: colors.indigo },
  thText: { color: '#fff', fontSize: 12, fontWeight: '700' },
  td: { fontSize: 13, color: colors.ink },
  export: { backgroundColor: colors.indigo, borderColor: colors.indigo, marginTop: space(5) },
  testBadge: { color: colors.indigoDeep, backgroundColor: '#FFD98A', alignSelf: 'flex-start', paddingHorizontal: 8, paddingVertical: 2, borderRadius: 6, fontSize: 11, fontWeight: '700', marginTop: space(2) },
  backdrop: { flex: 1, backgroundColor: 'rgba(20,14,50,0.55)', justifyContent: 'flex-end' },
  sheet: { backgroundColor: colors.cream, borderTopLeftRadius: 24, borderTopRightRadius: 24, padding: space(5), paddingBottom: space(8) },
  priceBox: { backgroundColor: '#fff', borderRadius: radius.md, borderWidth: 1, borderColor: colors.line, padding: space(4), marginVertical: space(4), alignItems: 'center' },
  price: { fontSize: 34, fontWeight: '800', color: colors.indigo, marginTop: space(1) },
});
