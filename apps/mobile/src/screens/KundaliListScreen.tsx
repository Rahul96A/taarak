import React, { useCallback, useState } from 'react';
import { FlatList, Pressable, RefreshControl, StyleSheet, Text, View } from 'react-native';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { api } from '../api/client';
import type { KundaliSummary } from '../api/types';
import { RASHI_NAMES } from '../astro/names';
import { useAuth } from '../auth/Auth';
import { Banner, Button, Empty } from '../components/ui';
import { Logo } from '../components/Logo';
import { useI18n } from '../i18n/I18n';
import type { RootStack } from '../navigation';
import { colors, radius, space, type } from '../theme';
import { errorText } from './errors';

export function KundaliListScreen(): React.JSX.Element {
  const nav = useNavigation<NativeStackNavigationProp<RootStack>>();
  const { t, lang } = useI18n();
  const { purchasesVersion } = useAuth();
  const [items, setItems] = useState<KundaliSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => {
    try {
      setError(null);
      setItems((await api.listKundalis()).items);
    } catch (e) {
      setError(errorText(e, t));
    }
  }, [t]);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load, purchasesVersion]),
  );

  const header = (
    <View>
      <View style={styles.hero}>
        <Logo size={56} />
        <View style={{ flex: 1, marginLeft: space(3) }}>
          <Text style={styles.heroTitle}>{t('tagline')}</Text>
        </View>
      </View>
      <Button title={`＋  ${t('createFree')}`} onPress={() => nav.navigate('KundaliForm')} testID="new-kundali" />
      {error ? <Banner tone="danger" text={error} /> : undefined}
    </View>
  );

  return (
    <FlatList
      style={{ backgroundColor: colors.cream }}
      contentContainerStyle={{ padding: space(4) }}
      data={items ?? []}
      keyExtractor={(k) => k.id}
      ListHeaderComponent={header}
      ListEmptyComponent={items ? <Empty text={t('emptyKundalis')} /> : undefined}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={async () => { setRefreshing(true); await load(); setRefreshing(false); }} />}
      renderItem={({ item }) => (
        <Pressable testID={`kundali-${item.name}`} style={({ pressed }) => [styles.item, pressed && { opacity: 0.8 }]} onPress={() => nav.navigate('KundaliDetail', { id: item.id })}>
          <View style={styles.avatar}>
            <Text style={styles.avatarText}>{item.name.slice(0, 1).toUpperCase()}</Text>
          </View>
          <View style={{ flex: 1 }}>
            <Text style={type.heading}>{item.name}</Text>
            <Text style={type.small}>{item.birthDate.split('-').reverse().join('/')} · {item.placeLabel}</Text>
            <Text style={[type.small, { color: colors.indigoSoft }]}>
              {t('lagna')}: {RASHI_NAMES[lang][item.lagnaSign]} · {t('moonSign')}: {RASHI_NAMES[lang][item.moonSign]}
            </Text>
          </View>
          {item.report.access === 'unlocked' ? <Text style={styles.badgeOk}>PDF ✓</Text> : item.report.access === 'pending' ? <Text style={styles.badgeWait}>⏳</Text> : undefined}
        </Pressable>
      )}
    />
  );
}

const styles = StyleSheet.create({
  hero: { flexDirection: 'row', alignItems: 'center', backgroundColor: colors.indigo, borderRadius: radius.lg, padding: space(4), marginBottom: space(2) },
  heroTitle: { color: '#fff', fontSize: 17, fontWeight: '700' },
  item: { flexDirection: 'row', alignItems: 'center', backgroundColor: '#fff', borderRadius: radius.lg, padding: space(4), marginTop: space(3), borderWidth: 1, borderColor: colors.line },
  avatar: { width: 44, height: 44, borderRadius: 22, backgroundColor: colors.saffronSoft, alignItems: 'center', justifyContent: 'center', marginRight: space(3) },
  avatarText: { fontSize: 18, fontWeight: '800', color: colors.saffron },
  badgeOk: { color: colors.success, fontWeight: '700', fontSize: 12 },
  badgeWait: { fontSize: 16 },
});
