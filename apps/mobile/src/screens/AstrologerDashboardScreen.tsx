import React, { useCallback, useEffect, useState } from 'react';
import { Pressable, StyleSheet, Switch, Text, View } from 'react-native';
import { api } from '../api/client';
import type { AstrologerProfile, Booking, Slot } from '../api/types';
import { useAuth } from '../auth/Auth';
import { Banner, Button, Card, Chip, Field, Loading, Row, Screen, SectionTitle } from '../components/ui';
import { useI18n } from '../i18n/I18n';
import { formatDateTime } from '../i18n/format';
import { LANGUAGE_NAMES, SPECIALTY_NAMES, type StringKey } from '../i18n/strings';
import type { ScreenProps } from '../navigation';
import { colors, radius, space, type } from '../theme';
import { STATUS_COLORS } from './BookingsScreen';
import { errorText } from './errors';
import { parseDate } from '../kundali/parse';

const LANGS = Object.keys(LANGUAGE_NAMES);
const SPECS = Object.keys(SPECIALTY_NAMES);

export function AstrologerDashboardScreen({ navigation }: ScreenProps<'AstrologerDashboard'>): React.JSX.Element {
  const { t, lang } = useI18n();
  const { reloadUser } = useAuth();
  const [profile, setProfile] = useState<AstrologerProfile | null | undefined>(undefined);
  const [form, setForm] = useState({ displayName: '', bio: '', languages: ['hi'] as string[], specialties: ['vedic'] as string[], experienceYears: '5' });
  const [editing, setEditing] = useState(false);
  const [inbox, setInbox] = useState<Booking[]>([]);
  const [slots, setSlots] = useState<Slot[]>([]);
  const [slotDate, setSlotDate] = useState('');
  const [slotTime, setSlotTime] = useState('');
  const [minutes, setMinutes] = useState(30);
  const [notice, setNotice] = useState<{ tone: 'success' | 'danger'; text: string } | null>(null);

  const load = useCallback(async () => {
    const me = await api.me();
    setProfile(me.astrologerProfile);
    if (me.astrologerProfile) {
      const p = me.astrologerProfile;
      setForm({ displayName: p.displayName, bio: p.bio, languages: p.languages, specialties: p.specialties, experienceYears: String(p.experienceYears) });
      if (p.status === 'approved') {
        const [i, s] = await Promise.all([api.inbox(), api.mySlots()]);
        setInbox(i.items);
        setSlots(s.items);
      }
    }
  }, []);
  useEffect(() => {
    void load().catch(() => setProfile(null));
  }, [load]);

  if (profile === undefined) return <Loading />;

  const toggle = (key: 'languages' | 'specialties', v: string) =>
    setForm((f) => ({ ...f, [key]: f[key].includes(v) ? f[key].filter((x) => x !== v) : [...f[key], v].slice(0, 6) }));

  const submit = async () => {
    try {
      await api.saveProfile({ ...form, experienceYears: Number(form.experienceYears) || 0 });
      setEditing(false);
      setNotice({ tone: 'success', text: t('st_pending') });
      await load();
    } catch (e) {
      setNotice({ tone: 'danger', text: errorText(e, t) });
    }
  };

  const addSlot = async () => {
    const [dd = '', mm = '', yyyy = ''] = slotDate.split('/');
    const date = parseDate(dd, mm, yyyy, { allowFuture: true });
    const tm = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(slotTime.trim());
    if (!date || !tm) return setNotice({ tone: 'danger', text: t('invalidDate') });
    const [y, mo, d] = date.split('-').map(Number);
    const start = new Date(y!, mo! - 1, d!, Number(tm[1]), Number(tm[2]));
    try {
      await api.addSlot(start.toISOString(), minutes);
      setSlotTime('');
      await load();
    } catch (e) {
      setNotice({ tone: 'danger', text: errorText(e, t) });
    }
  };

  const showForm = !profile || editing;
  return (
    <Screen>
      {profile ? (
        <Card>
          <Text style={type.label}>{t('profileStatus')}</Text>
          <Text style={[type.heading, { color: profile.status === 'approved' ? colors.success : colors.warning }]}>{t(`st_${profile.status}` as StringKey)}</Text>
          {profile.reviewNote ? <Text style={type.small}>{profile.reviewNote}</Text> : null}
          {profile.status === 'approved' ? (
            <Row style={{ justifyContent: 'space-between', marginTop: space(3) }}>
              <Text style={type.body}>{t('goOnline')}</Text>
              <Switch value={profile.isOnline} onValueChange={async (v) => { await api.setOnline(v); await load(); await reloadUser(); }} trackColor={{ true: colors.success }} />
            </Row>
          ) : null}
          {!editing ? <Button title={t('becomeAstrologer')} variant="ghost" onPress={() => setEditing(true)} /> : null}
        </Card>
      ) : null}
      {notice ? <Banner tone={notice.tone} text={notice.text} /> : null}

      {showForm ? (
        <>
          <Field label={t('displayName')} value={form.displayName} onChangeText={(v) => setForm({ ...form, displayName: v })} maxLength={60} />
          <Field label={t('bio')} value={form.bio} onChangeText={(v) => setForm({ ...form, bio: v })} multiline maxLength={1500} />
          <Text style={type.label}>{t('languages')}</Text>
          <Row style={{ flexWrap: 'wrap', marginVertical: space(2) }}>
            {LANGS.map((l) => <Chip key={l} label={LANGUAGE_NAMES[l]![lang]} selected={form.languages.includes(l)} onPress={() => toggle('languages', l)} />)}
          </Row>
          <Text style={type.label}>{t('specialties')}</Text>
          <Row style={{ flexWrap: 'wrap', marginVertical: space(2) }}>
            {SPECS.map((s) => <Chip key={s} label={SPECIALTY_NAMES[s]![lang]} selected={form.specialties.includes(s)} onPress={() => toggle('specialties', s)} />)}
          </Row>
          <Field label={t('experienceYears')} value={form.experienceYears} onChangeText={(v) => setForm({ ...form, experienceYears: v.replace(/\D/g, '') })} keyboardType="number-pad" maxLength={2} />
          <Button title={t('submitForReview')} onPress={submit} disabled={form.displayName.trim().length < 2 || form.bio.trim().length < 20 || !form.languages.length || !form.specialties.length} />
        </>
      ) : null}

      {profile?.status === 'approved' ? (
        <>
          <SectionTitle>{t('inbox')}</SectionTitle>
          {inbox.length === 0 ? <Text style={type.small}>{t('nothingHere')}</Text> : null}
          {inbox.map((b) => (
            <Pressable key={b.id} style={styles.item} onPress={() => navigation.navigate('Chat', { bookingId: b.id, title: b.clientName, status: b.status, asAstrologer: true })}>
              <View style={{ flex: 1 }}>
                <Text style={type.heading}>{b.clientName}</Text>
                <Text style={type.small}>{formatDateTime(b.startsAt, lang)}</Text>
                {b.topic ? <Text style={type.small}>{b.topic}</Text> : null}
              </View>
              <Text style={{ color: STATUS_COLORS[b.status], fontWeight: '700' }}>{t(`status_${b.status}` as StringKey)}</Text>
            </Pressable>
          ))}

          <SectionTitle>{t('mySlots')}</SectionTitle>
          {slots.map((s) => (
            <Row key={s.id} style={styles.item}>
              <Text style={[type.body, { flex: 1 }]}>{formatDateTime(s.startsAt, lang)} ({s.status})</Text>
              {s.status === 'open' ? <Button title="✕" variant="ghost" onPress={async () => { await api.cancelSlot(s.id); await load(); }} /> : null}
            </Row>
          ))}
          <Card>
            <Text style={type.heading}>{t('addSlot')}</Text>
            <Field label={t('slotDate')} value={slotDate} onChangeText={setSlotDate} placeholder="25/12/2026" />
            <Field label={t('slotTime')} value={slotTime} onChangeText={setSlotTime} placeholder="18:30" />
            <Row style={{ flexWrap: 'wrap' }}>
              {[15, 30, 45, 60].map((m) => <Chip key={m} label={`${m} ${t('minutes')}`} selected={minutes === m} onPress={() => setMinutes(m)} />)}
            </Row>
            <Button title={t('addSlot')} onPress={addSlot} />
          </Card>
        </>
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  item: { flexDirection: 'row', alignItems: 'center', backgroundColor: '#fff', borderRadius: radius.md, padding: space(3), marginBottom: space(2), borderWidth: 1, borderColor: colors.line },
});
