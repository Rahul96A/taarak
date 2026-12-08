import React, { useCallback, useEffect, useState } from 'react';
import { Text } from 'react-native';
import { api } from '../api/client';
import type { AbuseReport, AstrologerProfile } from '../api/types';
import { Button, Card, Row, Screen, SectionTitle } from '../components/ui';
import { useI18n } from '../i18n/I18n';
import { type } from '../theme';

export function ModerationScreen(): React.JSX.Element {
  const { t } = useI18n();
  const [profiles, setProfiles] = useState<AstrologerProfile[]>([]);
  const [reports, setReports] = useState<AbuseReport[]>([]);
  const [details, setDetails] = useState<Record<string, AbuseReport>>({});

  const load = useCallback(async () => {
    const [p, r] = await Promise.all([api.modProfiles(), api.modReports()]);
    setProfiles(p.items);
    setReports(r.items);
  }, []);
  useEffect(() => {
    void load().catch(() => undefined);
  }, [load]);

  return (
    <Screen>
      <SectionTitle>{t('pendingProfiles')}</SectionTitle>
      {profiles.length === 0 ? <Text style={type.small}>{t('nothingHere')}</Text> : null}
      {profiles.map((p) => (
        <Card key={p.id}>
          <Text style={type.heading}>{p.displayName}</Text>
          <Text style={type.small}>{p.email} · {p.experienceYears} yrs · {p.languages.join(', ')} · {p.specialties.join(', ')}</Text>
          <Text style={[type.body, { marginTop: 8 }]}>{p.bio}</Text>
          <Row style={{ marginTop: 8, gap: 8 }}>
            <Button title={t('approve')} onPress={async () => { await api.moderate(p.id, 'approve'); await load(); }} style={{ flex: 1 }} testID={`approve-${p.displayName}`} />
            <Button title={t('reject')} variant="ghost" onPress={async () => { await api.moderate(p.id, 'reject', 'Profile does not meet guidelines'); await load(); }} style={{ flex: 1 }} />
          </Row>
        </Card>
      ))}

      <SectionTitle>{t('openReports')}</SectionTitle>
      {reports.length === 0 ? <Text style={type.small}>{t('nothingHere')}</Text> : null}
      {reports.map((r) => (
        <Card key={r.id}>
          <Text style={type.heading}>{r.targetType}</Text>
          <Text style={type.body}>{r.reason}</Text>
          {details[r.id] ? <Text style={[type.small, { marginTop: 8 }]}>{JSON.stringify(details[r.id]!.content, null, 1)}</Text> : (
            <Button title="View content" variant="ghost" onPress={async () => { const d = await api.modReport(r.id); setDetails((x) => ({ ...x, [r.id]: d })); }} />
          )}
          <Row style={{ gap: 8 }}>
            <Button title={t('dismiss')} variant="ghost" onPress={async () => { await api.resolveReport(r.id, 'dismissed'); await load(); }} style={{ flex: 1 }} />
            <Button title={t('resolve')} onPress={async () => { await api.resolveReport(r.id, 'resolved'); await load(); }} style={{ flex: 1 }} />
          </Row>
          {r.targetType === 'astrologer' ? (
            <Button title={t('suspend')} variant="danger" onPress={async () => { await api.resolveReport(r.id, 'resolved', true); await load(); }} />
          ) : null}
        </Card>
      ))}
    </Screen>
  );
}
