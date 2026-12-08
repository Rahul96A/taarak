import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, FlatList, KeyboardAvoidingView, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { api } from '../api/client';
import type { ChatMessage } from '../api/types';
import { Banner, Button } from '../components/ui';
import { useI18n } from '../i18n/I18n';
import { formatTime } from '../i18n/format';
import type { ScreenProps } from '../navigation';
import { colors, radius, space, type } from '../theme';

/** Private 1:1 chat for a confirmed booking. Polls every 4 s while open. */
export function ChatScreen({ route, navigation }: ScreenProps<'Chat'>): React.JSX.Element {
  const { bookingId, status: initialStatus, asAstrologer } = route.params;
  const { t, lang } = useI18n();
  const insets = useSafeAreaInsets();
  const [status, setStatus] = useState(initialStatus);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const lastId = useRef(0);

  const poll = useCallback(async () => {
    try {
      const r = await api.messages(bookingId, lastId.current);
      if (r.items.length) {
        lastId.current = r.items[r.items.length - 1]!.id;
        setMessages((m) => [...m, ...r.items]);
      }
    } catch {
      /* transient; next poll retries */
    }
  }, [bookingId]);

  useEffect(() => {
    void poll();
    const id = setInterval(poll, 4000);
    return () => clearInterval(id);
  }, [poll]);

  const send = async () => {
    const body = text.trim();
    if (!body) return;
    setSending(true);
    try {
      const m = await api.sendMessage(bookingId, body);
      lastId.current = Math.max(lastId.current, m.id);
      setMessages((x) => [...x, m]);
      setText('');
    } catch {
      /* keep text so the user can retry */
    } finally {
      setSending(false);
    }
  };

  const reportMessage = (m: ChatMessage) =>
    Alert.alert(t('report'), m.body.slice(0, 120), [
      { text: t('cancel'), style: 'cancel' },
      { text: t('report'), style: 'destructive', onPress: () => void api.report('message', String(m.id), 'Reported from chat').then(() => Alert.alert(t('reportSent'))) },
    ]);

  const act = async (action: 'confirm' | 'decline' | 'cancel' | 'complete') => {
    const r = await api.bookingAction(bookingId, action);
    setStatus(r.status);
    if (action !== 'confirm') navigation.goBack();
  };

  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: colors.cream }} behavior="height">
      {status !== 'confirmed' ? (
        <View style={{ padding: space(4) }}>
          <Banner tone="info" text={t('chatClosed')} />
          {asAstrologer && status === 'requested' ? (
            <>
              <Button title={t('confirm')} onPress={() => act('confirm')} />
              <Button title={t('decline')} variant="ghost" onPress={() => act('decline')} />
            </>
          ) : null}
        </View>
      ) : null}
      <FlatList
        style={{ flex: 1 }}
        contentContainerStyle={{ padding: space(4) }}
        data={messages}
        keyExtractor={(m) => String(m.id)}
        renderItem={({ item }) => (
          <Pressable onLongPress={() => !item.mine && reportMessage(item)} style={[styles.bubble, item.mine ? styles.mine : styles.theirs]}>
            <Text style={[type.body, item.mine && { color: '#fff' }]}>{item.body}</Text>
            <Text style={[styles.time, item.mine && { color: '#D9D3F2' }]}>{formatTime(item.createdAt, lang)}</Text>
          </Pressable>
        )}
      />
      {status === 'confirmed' ? (
        <View style={[styles.composer, { paddingBottom: space(2) + insets.bottom }]}>
          <TextInput style={styles.input} value={text} onChangeText={setText} placeholder={t('typeMessage')} placeholderTextColor={colors.muted} maxLength={2000} multiline testID="chat-input" />
          <Button title={t('send')} onPress={send} loading={sending} disabled={!text.trim()} style={{ marginLeft: space(2) }} testID="chat-send" />
        </View>
      ) : null}
      {status === 'confirmed' || status === 'requested' ? (
        <View style={{ flexDirection: 'row', justifyContent: 'center', paddingBottom: insets.bottom }}>
          {asAstrologer && status === 'confirmed' ? <Button title={t('complete')} variant="ghost" onPress={() => act('complete')} /> : null}
          <Button title={t('cancelBooking')} variant="ghost" onPress={() => act('cancel')} />
        </View>
      ) : null}
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  bubble: { maxWidth: '80%', borderRadius: radius.lg, padding: space(3), marginBottom: space(2) },
  mine: { alignSelf: 'flex-end', backgroundColor: colors.indigo },
  theirs: { alignSelf: 'flex-start', backgroundColor: '#fff', borderWidth: 1, borderColor: colors.line },
  time: { fontSize: 11, color: colors.muted, marginTop: 4, alignSelf: 'flex-end' },
  composer: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: space(3), paddingTop: space(2), backgroundColor: '#fff', borderTopWidth: 1, borderColor: colors.line },
  input: { flex: 1, maxHeight: 120, backgroundColor: colors.cream, borderRadius: radius.md, paddingHorizontal: space(3), paddingVertical: space(2.5), fontSize: 15, color: colors.ink },
});
