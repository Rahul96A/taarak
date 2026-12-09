import React, { useState } from 'react';
import { Linking, Modal, StyleSheet, Text, TextInput, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { api } from '../api/client';
import { useAuth } from '../auth/Auth';
import { Banner, Button, Card, Chip, Row, Screen, SectionTitle } from '../components/ui';
import { useI18n } from '../i18n/I18n';
import type { RootStack } from '../navigation';
import { appConfig } from '../platform/native';
import { colors, radius, space, type } from '../theme';

export const PRIVACY_URL = 'https://rahul96a.github.io/taarak/privacy/';

export function ProfileScreen(): React.JSX.Element {
  const nav = useNavigation<NativeStackNavigationProp<RootStack>>();
  const { t, lang, setLang } = useI18n();
  const { user, signOut, deleteAccount } = useAuth();
  const [confirmText, setConfirmText] = useState('');
  const [deleting, setDeleting] = useState(false);
  const [showDelete, setShowDelete] = useState(false);
  const [error, setError] = useState(false);
  const cfg = appConfig();

  const changeLang = (l: 'en' | 'hi') => {
    setLang(l);
    void api.updateMe({ locale: l }).catch(() => undefined);
  };

  return (
    <Screen>
      <Card>
        <Text style={type.heading}>{user?.displayName || user?.email}</Text>
        <Text style={type.small}>{user?.email}</Text>
      </Card>
      <SectionTitle>{t('language')}</SectionTitle>
      <Row>
        <Chip label="English" selected={lang === 'en'} onPress={() => changeLang('en')} />
        <Chip label="हिंदी" selected={lang === 'hi'} onPress={() => changeLang('hi')} />
      </Row>
      <SectionTitle> </SectionTitle>
      <Button title={user?.role === 'astrologer' ? t('astrologerDashboard') : t('becomeAstrologer')} variant="secondary" onPress={() => nav.navigate('AstrologerDashboard')} testID="astro-dashboard" />
      {user?.role === 'moderator' ? <Button title={t('moderation')} variant="secondary" onPress={() => nav.navigate('Moderation')} testID="moderation" /> : null}
      <Button title={t('privacyPolicy')} variant="ghost" onPress={() => Linking.openURL(PRIVACY_URL)} />
      <Button title={t('signOut')} variant="ghost" onPress={signOut} testID="sign-out" />
      <Button title={t('deleteAccount')} variant="ghost" onPress={() => setShowDelete(true)} testID="delete-account" />
      <Text style={[type.small, { textAlign: 'center', marginTop: space(4) }]}>{t('dataAttribution')}</Text>
      <Text style={[type.small, { textAlign: 'center' }]}>Taarak {cfg.versionName} ({cfg.buildType})</Text>

      <Modal visible={showDelete} transparent animationType="fade" onRequestClose={() => setShowDelete(false)}>
        <View style={styles.backdrop}>
          <View style={styles.sheet}>
            <Text style={type.title}>{t('deleteAccount')}</Text>
            <Text style={[type.body, { marginVertical: space(3) }]}>{t('deleteAccountBody')}</Text>
            <TextInput style={styles.input} value={confirmText} onChangeText={setConfirmText} autoCapitalize="characters" placeholder="DELETE" placeholderTextColor={colors.muted} testID="delete-confirm" />
            {error ? <Banner tone="danger" text={t('errorGeneric')} /> : null}
            <Button
              title={t('deleteAccount')}
              variant="danger"
              disabled={confirmText !== 'DELETE'}
              loading={deleting}
              testID="delete-account-confirm"
              onPress={async () => {
                setDeleting(true);
                setError(false);
                try {
                  await deleteAccount();
                } catch {
                  setError(true);
                  setDeleting(false);
                }
              }}
            />
            <Button title={t('cancel')} variant="ghost" onPress={() => setShowDelete(false)} />
          </View>
        </View>
      </Modal>
    </Screen>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: 'rgba(20,14,50,0.55)', justifyContent: 'center', padding: space(4) },
  sheet: { backgroundColor: colors.cream, borderRadius: 24, padding: space(5) },
  input: { backgroundColor: '#fff', borderWidth: 1, borderColor: colors.line, borderRadius: radius.md, padding: space(3), fontSize: 16, color: colors.ink },
});
