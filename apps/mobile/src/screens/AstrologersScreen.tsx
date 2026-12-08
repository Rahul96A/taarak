import React, { useCallback, useEffect, useState } from 'react';
import { FlatList, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { api } from '../api/client';
import type { AstrologerProfile } from '../api/types';
import { Banner, Chip, Empty } from '../components/ui';
import { useI18n } from '../i18n/I18n';
import { formatDateTime } from '../i18n/format';
import { LANGUAGE_NAMES, SPECIALTY_NAMES } from '../i18n/strings';
import type { RootStack } from '../navigation';
import { colors, radius, space, type } from '../theme';
import { errorText } from './errors';

const LANGS = ['hi', 'en', 'bn', 'ta', 'te', 'mr', 'gu', 'kn', 'ml', 'pa', 'or'];
const SPECS = ['vedic', 'kp', 'numerology', 'tarot', 'vastu', 'palmistry', 'marriage', 'career', 'health'];

export function AstrologersScreen(): React.JSX.Element {
  const nav = useNavigation<NativeStackNavigationProp<RootStack>>();
  const { t, lang } = useI18n();
  const [language, setLanguage] = useState<string | undefined>();
  const [specialty, setSpecialty] = useState<string | undefined>();
  const [online, setOnline] = useState(false);
  const [items, setItems] = useState<AstrologerProfile[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setError(null);
      setItems((await api.astrologers({ language, specialty, online })).items);
    } catch (e) {
      setError(errorText(e, t));
    }
  }, [language, specialty, online, t]);

  useEffect(() => {
    void load();
  }, [load]);

  const filters = (
    <View>
      <Text style={type.label}>{t('filterLanguage')}</Text>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.filterRow}>
        <Chip label={t('all')} selected={!language} onPress={() => setLanguage(undefined)} />
        {LANGS.map((l) => <Chip key={l} label={LANGUAGE_NAMES[l]![lang]} selected={language === l} onPress={() => setLanguage(l)} />)}
      </ScrollView>
      <Text style={type.label}>{t('filterSpecialty')}</Text>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.filterRow}>
        <Chip label={t('all')} selected={!specialty} onPress={() => setSpecialty(undefined)} />
        {SPECS.map((s) => <Chip key={s} label={SPECIALTY_NAMES[s]![lang]} selected={specialty === s} onPress={() => setSpecialty(s)} />)}
      </ScrollView>
      <View style={{ flexDirection: 'row' }}>
        <Chip label={`● ${t('onlineOnly')}`} selected={online} onPress={() => setOnline(!online)} />
      </View>
      {error ? <Banner tone="danger" text={error} /> : undefined}
    </View>
  );

  return (
    <FlatList
      style={{ backgroundColor: colors.cream }}
      contentContainerStyle={{ padding: space(4) }}
      data={items ?? []}
      keyExtractor={(a) => a.id}
      ListHeaderComponent={filters}
      ListEmptyComponent={items ? <Empty text={t('noAstrologers')} /> : undefined}
      renderItem={({ item }) => (
        <Pressable style={styles.card} onPress={() => nav.navigate('Astrologer', { id: item.id })} testID={`astrologer-${item.displayName}`}>
          <View style={styles.avatar}><Text style={styles.avatarText}>{item.displayName.slice(0, 1)}</Text></View>
          <View style={{ flex: 1 }}>
            <Text style={type.heading}>{item.displayName}</Text>
            <Text style={type.small}>{item.specialties.map((s) => SPECIALTY_NAMES[s]?.[lang] ?? s).join(' · ')}</Text>
            <Text style={type.small}>{item.languages.map((l) => LANGUAGE_NAMES[l]?.[lang] ?? l).join(', ')} · {t('experience', { n: item.experienceYears })}</Text>
            {item.nextSlot ? <Text style={[type.small, { color: colors.indigoSoft }]}>{t('nextSlot')}: {formatDateTime(item.nextSlot, lang)}</Text> : undefined}
          </View>
          <Text style={[styles.status, { color: item.isOnline ? colors.success : colors.muted }]}>● {item.isOnline ? t('online') : t('offline')}</Text>
        </Pressable>
      )}
    />
  );
}

const styles = StyleSheet.create({
  filterRow: { marginTop: space(1.5), marginBottom: space(2) },
  card: { flexDirection: 'row', alignItems: 'flex-start', backgroundColor: '#fff', borderRadius: radius.lg, padding: space(4), marginTop: space(3), borderWidth: 1, borderColor: colors.line },
  avatar: { width: 48, height: 48, borderRadius: 24, backgroundColor: colors.indigo, alignItems: 'center', justifyContent: 'center', marginRight: space(3) },
  avatarText: { color: '#fff', fontSize: 20, fontWeight: '800' },
  status: { fontSize: 12, fontWeight: '700' },
});
