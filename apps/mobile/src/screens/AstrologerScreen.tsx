import React, { useCallback, useEffect, useState } from 'react';
import { Text } from 'react-native';
import { api } from '../api/client';
import type { AstrologerProfile, Slot } from '../api/types';
import { Banner, Button, Card, Chip, Field, Loading, Row, Screen, SectionTitle } from '../components/ui';
import { useI18n } from '../i18n/I18n';
import { formatSlot } from '../i18n/format';
import { LANGUAGE_NAMES, SPECIALTY_NAMES } from '../i18n/strings';
import type { ScreenProps } from '../navigation';
import { colors, space, type } from '../theme';
import { errorText } from './errors';

export function AstrologerScreen({ route }: ScreenProps<'Astrologer'>): React.JSX.Element {
  const { t, lang } = useI18n();
  const [a, setA] = useState<(AstrologerProfile & { slots: Slot[] }) | null>(null);
  const [slot, setSlot] = useState<string | null>(null);
  const [topic, setTopic] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ tone: 'success' | 'danger'; text: string } | null>(null);
  const [reporting, setReporting] = useState(false);
  const [reason, setReason] = useState('');

  const load = useCallback(async () => {
    try {
      setA(await api.astrologer(route.params.id));
    } catch (e) {
      setNotice({ tone: 'danger', text: errorText(e, t) });
    }
  }, [route.params.id, t]);
  useEffect(() => {
    void load();
  }, [load]);

  if (!a) return notice ? <Screen><Banner tone="danger" text={notice.text} /></Screen> : <Loading />;

  const book = async () => {
    if (!slot) return;
    setBusy(true);
    try {
      await api.book(slot, topic.trim());
      setNotice({ tone: 'success', text: t('bookingRequested') });
      setSlot(null);
      setTopic('');
      await load();
    } catch (e) {
      setNotice({ tone: 'danger', text: errorText(e, t) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Screen>
      <Text style={type.title}>{a.displayName}</Text>
      <Text style={[type.small, { color: a.isOnline ? colors.success : colors.muted }]}>● {a.isOnline ? t('online') : t('offline')} · {t('experience', { n: a.experienceYears })}</Text>
      <Card style={{ marginTop: space(3) }}>
        <Text style={type.body}>{a.bio}</Text>
        <Text style={[type.small, { marginTop: space(2) }]}>{a.languages.map((l) => LANGUAGE_NAMES[l]?.[lang] ?? l).join(', ')}</Text>
        <Text style={type.small}>{a.specialties.map((s) => SPECIALTY_NAMES[s]?.[lang] ?? s).join(' · ')}</Text>
      </Card>
      <SectionTitle>{t('availableSlots')}</SectionTitle>
      {a.slots.length === 0 ? <Text style={type.small}>{t('noSlots')}</Text> : null}
      <Row style={{ flexWrap: 'wrap' }}>
        {a.slots.map((s) => (
          <Chip key={s.id} label={formatSlot(s.startsAt, lang)} selected={slot === s.id} onPress={() => setSlot(s.id)} />
        ))}
      </Row>
      {slot ? (
        <>
          <Field label={t('topic')} value={topic} onChangeText={setTopic} maxLength={300} multiline />
          <Button title={t('book')} onPress={book} loading={busy} testID="book" />
        </>
      ) : null}
      {notice ? <Banner tone={notice.tone} text={notice.text} /> : null}
      {reporting ? (
        <>
          <Field label={t('reportReason')} value={reason} onChangeText={setReason} maxLength={1000} multiline />
          <Button
            title={t('report')}
            variant="danger"
            disabled={reason.trim().length < 3}
            onPress={async () => {
              await api.report('astrologer', a.id, reason.trim()).catch(() => undefined);
              setReporting(false);
              setReason('');
              setNotice({ tone: 'success', text: t('reportSent') });
            }}
          />
        </>
      ) : (
        <Button title={t('report')} variant="ghost" onPress={() => setReporting(true)} />
      )}
    </Screen>
  );
}
