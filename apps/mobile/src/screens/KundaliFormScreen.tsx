import React, { useEffect, useRef, useState } from 'react';
import { Modal, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { api } from '../api/client';
import type { City, PlaceResolution } from '../api/types';
import { Banner, Button, Card, Chip, Field, Row, Screen } from '../components/ui';
import { useI18n } from '../i18n/I18n';
import type { ScreenProps } from '../navigation';
import { colors, radius, space, type } from '../theme';
import { errorText } from './errors';
import { parseDate, parseTime } from '../kundali/parse';

export function KundaliFormScreen({ navigation }: ScreenProps<'KundaliForm'>): React.JSX.Element {
  const { t } = useI18n();
  const [name, setName] = useState('');
  const [gender, setGender] = useState<'male' | 'female' | 'other' | 'unspecified'>('unspecified');
  const [dd, setDd] = useState('');
  const [mm, setMm] = useState('');
  const [yyyy, setYyyy] = useState('');
  const [hh, setHh] = useState('');
  const [mi, setMi] = useState('');
  const [pm, setPm] = useState(false);
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<City[]>([]);
  const [searching, setSearching] = useState(false);
  const [pending, setPending] = useState<PlaceResolution | null>(null);
  const [confirmed, setConfirmed] = useState<{ res: PlaceResolution; choice?: 'earlier' | 'later' } | null>(null);
  const [choice, setChoice] = useState<'earlier' | 'later' | undefined>();
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const seq = useRef(0);

  const date = parseDate(dd, mm, yyyy);
  const time = parseTime(hh, mi, pm);

  // Changing date or time invalidates a confirmation (the historical offset may differ).
  useEffect(() => setConfirmed(null), [date, time]);

  useEffect(() => {
    const q = query.trim();
    if (q.length < 2 || confirmed) {
      setResults([]);
      return;
    }
    const id = ++seq.current;
    setSearching(true);
    const timer = setTimeout(() => {
      api
        .searchPlaces(q)
        .then((r) => id === seq.current && setResults(r.results))
        .catch(() => id === seq.current && setResults([]))
        .finally(() => id === seq.current && setSearching(false));
    }, 300);
    return () => clearTimeout(timer);
  }, [query, confirmed]);

  const pickCity = async (c: City) => {
    setError(null);
    if (!date) return setError(t('invalidDate'));
    if (!time) return setError(t('invalidTime'));
    try {
      const res = await api.resolvePlace(c.id, date, time);
      setChoice(undefined);
      setPending(res);
    } catch (e) {
      setError(errorText(e, t));
    }
  };

  const submit = async () => {
    setError(null);
    if (!name.trim()) return setError(t('nameRequired'));
    if (!date) return setError(t('invalidDate'));
    if (!time) return setError(t('invalidTime'));
    if (!confirmed) return setError(t('placeRequired'));
    setSaving(true);
    try {
      const k = await api.createKundali({ name: name.trim(), gender, birthDate: date, birthTime: time, cityId: confirmed.res.city.id, timeChoice: confirmed.choice });
      navigation.replace('KundaliDetail', { id: k.id });
    } catch (e) {
      setError(errorText(e, t));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Screen>
      <Field label={t('name')} value={name} onChangeText={setName} maxLength={80} testID="name" />
      <Text style={type.label}>{t('gender')}</Text>
      <Row style={{ flexWrap: 'wrap', marginTop: space(1.5), marginBottom: space(3) }}>
        {(['male', 'female', 'other', 'unspecified'] as const).map((g) => (
          <Chip key={g} label={t(g === 'unspecified' ? 'preferNot' : g)} selected={gender === g} onPress={() => setGender(g)} />
        ))}
      </Row>

      <Text style={type.label}>{t('dob')}</Text>
      <Row style={styles.triple}>
        <TextInput testID="dob-dd" style={[styles.box, { flex: 1 }]} placeholder="DD" keyboardType="number-pad" maxLength={2} value={dd} onChangeText={setDd} placeholderTextColor={colors.muted} />
        <TextInput testID="dob-mm" style={[styles.box, { flex: 1 }]} placeholder="MM" keyboardType="number-pad" maxLength={2} value={mm} onChangeText={setMm} placeholderTextColor={colors.muted} />
        <TextInput testID="dob-yyyy" style={[styles.box, { flex: 1.6 }]} placeholder="YYYY" keyboardType="number-pad" maxLength={4} value={yyyy} onChangeText={setYyyy} placeholderTextColor={colors.muted} />
      </Row>
      <Text style={[type.small, { marginBottom: space(4) }]}>{t('dobHint')}</Text>

      <Text style={type.label}>{t('tob')}</Text>
      <Row style={styles.triple}>
        <TextInput testID="tob-hh" style={[styles.box, { flex: 1 }]} placeholder="HH" keyboardType="number-pad" maxLength={2} value={hh} onChangeText={setHh} placeholderTextColor={colors.muted} />
        <TextInput testID="tob-mm" style={[styles.box, { flex: 1 }]} placeholder="MM" keyboardType="number-pad" maxLength={2} value={mi} onChangeText={setMi} placeholderTextColor={colors.muted} />
        <Chip label={t('am')} selected={!pm} onPress={() => setPm(false)} testID="tob-am" />
        <Chip label={t('pm')} selected={pm} onPress={() => setPm(true)} testID="tob-pm" />
      </Row>
      <Text style={[type.small, { marginBottom: space(4) }]}>{t('tobHint')}</Text>

      <Text style={type.label}>{t('birthplace')}</Text>
      {confirmed ? (
        <Card style={{ marginTop: space(2), borderColor: colors.success }}>
          <Text style={type.heading}>✓ {confirmed.res.label}</Text>
          <Text style={type.small}>
            {confirmed.res.city.lat.toFixed(4)}°, {confirmed.res.city.lon.toFixed(4)}° · {confirmed.res.timezone} ·{' '}
            {(confirmed.res.options.find((o) => o.choice === (confirmed.choice ?? 'only')) ?? confirmed.res.options[0])?.offsetLabel}
          </Text>
          <Button title={t('chooseAnother')} variant="ghost" onPress={() => { setConfirmed(null); setQuery(''); }} />
        </Card>
      ) : (
        <View style={{ marginTop: space(1.5) }}>
          <TextInput testID="city-search" style={styles.box} placeholder={t('searchCity')} value={query} onChangeText={setQuery} placeholderTextColor={colors.muted} />
          {results.map((c) => (
            <Pressable key={c.id} testID={`city-${c.name}`} style={styles.result} onPress={() => pickCity(c)}>
              <Text style={type.body}>{c.name}</Text>
              <Text style={type.small}>{[c.admin1Name, c.countryName].filter(Boolean).join(', ')}</Text>
            </Pressable>
          ))}
          {!searching && query.trim().length >= 2 && results.length === 0 ? <Text style={[type.small, { marginTop: space(2) }]}>{t('noCities')}</Text> : null}
        </View>
      )}

      {error ? <Banner tone="danger" text={error} /> : null}
      <Button title={t('generate')} onPress={submit} loading={saving} testID="generate" style={{ marginTop: space(4) }} />

      <Modal visible={!!pending} transparent animationType="fade" onRequestClose={() => setPending(null)}>
        <View style={styles.backdrop}>
          <View style={styles.sheet} testID="confirm-city">
            <Text style={type.title}>{t('confirmCity')}</Text>
            <Text style={[type.small, { marginVertical: space(2) }]}>{t('confirmCityBody')}</Text>
            {pending ? (
              <>
                <Text style={[type.heading, { marginTop: space(2) }]}>{pending.label}</Text>
                <Info label={t('coordinates')} value={`${pending.city.lat.toFixed(4)}°, ${pending.city.lon.toFixed(4)}°`} />
                <Info label={t('timeZone')} value={pending.timezone} />
                {pending.status === 'ok' ? <Info label={t('offsetAtBirth')} value={`${pending.options[0]!.offsetLabel} ${pending.options[0]!.abbreviation}`} /> : null}
                {pending.status === 'ambiguous' ? (
                  <View style={{ marginTop: space(2) }}>
                    <Text style={type.small}>{t('ambiguousTime')}</Text>
                    <Row style={{ marginTop: space(2), flexWrap: 'wrap' }}>
                      {pending.options.map((o) => (
                        <Chip key={o.choice} label={`${t(o.choice === 'earlier' ? 'firstOccurrence' : 'secondOccurrence')} (${o.offsetLabel})`} selected={choice === o.choice} onPress={() => setChoice(o.choice as 'earlier' | 'later')} />
                      ))}
                    </Row>
                  </View>
                ) : null}
                {pending.status === 'nonexistent' ? <Banner tone="warning" text={t('skippedTime')} /> : null}
                <Button
                  testID="confirm-city-yes"
                  title={t('thisIsCorrect')}
                  disabled={pending.status === 'nonexistent' || (pending.status === 'ambiguous' && !choice)}
                  onPress={() => {
                    setConfirmed({ res: pending, choice: pending.status === 'ambiguous' ? choice : undefined });
                    setPending(null);
                    setResults([]);
                  }}
                />
                <Button title={t('chooseAnother')} variant="ghost" onPress={() => setPending(null)} />
              </>
            ) : null}
          </View>
        </View>
      </Modal>
    </Screen>
  );
}

function Info({ label, value }: { label: string; value: string }): React.JSX.Element {
  return (
    <View style={{ marginTop: space(2) }}>
      <Text style={type.label}>{label}</Text>
      <Text style={type.body}>{value}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  triple: { gap: space(2), marginTop: space(1.5), marginBottom: space(1) },
  box: { backgroundColor: '#fff', borderWidth: 1, borderColor: colors.line, borderRadius: radius.md, paddingHorizontal: space(3.5), paddingVertical: space(3), fontSize: 16, color: colors.ink },
  result: { backgroundColor: '#fff', borderBottomWidth: 1, borderColor: colors.line, padding: space(3) },
  backdrop: { flex: 1, backgroundColor: 'rgba(20,14,50,0.55)', justifyContent: 'flex-end' },
  sheet: { backgroundColor: colors.cream, borderTopLeftRadius: 24, borderTopRightRadius: 24, padding: space(5), paddingBottom: space(8) },
});
