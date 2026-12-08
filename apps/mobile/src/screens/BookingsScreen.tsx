import React, { useCallback, useState } from 'react';
import { FlatList, Pressable, StyleSheet, Text, View } from 'react-native';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { api } from '../api/client';
import type { Booking } from '../api/types';
import { Empty } from '../components/ui';
import { useI18n } from '../i18n/I18n';
import { formatDateTime } from '../i18n/format';
import type { StringKey } from '../i18n/strings';
import type { RootStack } from '../navigation';
import { colors, radius, space, type } from '../theme';

export const STATUS_COLORS: Record<Booking['status'], string> = {
  requested: colors.warning, confirmed: colors.success, declined: colors.danger, cancelled: colors.muted, completed: colors.indigoSoft,
};

export function BookingsScreen(): React.JSX.Element {
  const nav = useNavigation<NativeStackNavigationProp<RootStack>>();
  const { t, lang } = useI18n();
  const [items, setItems] = useState<Booking[] | null>(null);
  useFocusEffect(
    useCallback(() => {
      api.myBookings().then((r) => setItems(r.items)).catch(() => setItems([]));
    }, []),
  );
  return (
    <FlatList
      style={{ backgroundColor: colors.cream }}
      contentContainerStyle={{ padding: space(4) }}
      data={items ?? []}
      keyExtractor={(b) => b.id}
      ListEmptyComponent={items ? <Empty text={t('noBookings')} /> : undefined}
      renderItem={({ item }) => (
        <Pressable style={styles.card} onPress={() => nav.navigate('Chat', { bookingId: item.id, title: item.astrologerName, status: item.status })}>
          <View style={{ flex: 1 }}>
            <Text style={type.heading}>{item.astrologerName}</Text>
            <Text style={type.small}>{formatDateTime(item.startsAt, lang)}</Text>
            {item.topic ? <Text style={type.small} numberOfLines={1}>{item.topic}</Text> : undefined}
          </View>
          <Text style={[styles.status, { color: STATUS_COLORS[item.status] }]}>{t(`status_${item.status}` as StringKey)}</Text>
        </Pressable>
      )}
    />
  );
}

const styles = StyleSheet.create({
  card: { flexDirection: 'row', alignItems: 'center', backgroundColor: '#fff', borderRadius: radius.lg, padding: space(4), marginBottom: space(3), borderWidth: 1, borderColor: colors.line },
  status: { fontWeight: '700', fontSize: 13 },
});
