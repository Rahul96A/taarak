import React, { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useAuth } from '../auth/Auth';
import { Banner, Button, Chip, Field, Row } from '../components/ui';
import { Logo } from '../components/Logo';
import { useI18n } from '../i18n/I18n';
import { api } from '../api/client';
import { appConfig } from '../platform/native';
import { colors, space, type } from '../theme';
import { errorText } from './errors';

export function SignInScreen(): React.JSX.Element {
  const { t, lang, setLang } = useI18n();
  const auth = useAuth();
  const insets = useSafeAreaInsets();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [email, setEmail] = useState('');
  const cfg = appConfig();
  // Test builds ask the server which sign-in it offers: a public demo server allows only random demo accounts.
  const [server, setServer] = useState<{ devLogin: boolean; demoLogin?: boolean } | null>(null);
  useEffect(() => {
    if (!cfg.devLogin) return;
    let live = true;
    const load = (attempt: number) =>
      api.serverConfig().then(
        (c) => live && setServer(c),
        () => live && attempt < 5 && setTimeout(() => load(attempt + 1), 3000),
      );
    void load(0);
    return () => {
      live = false;
    };
  }, [cfg.devLogin]);
  const showDemo = cfg.devLogin && server?.demoLogin === true;
  const showDevEmail = cfg.devLogin && (server ? server.devLogin : true);

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (e) {
      if (String((e as Error).message).includes('canceled')) setError(null);
      else setError(errorText(e, t));
    } finally {
      setBusy(false);
    }
  };

  return (
    <View style={[styles.root, { paddingTop: insets.top + space(10), paddingBottom: insets.bottom + space(6) }]}>
      <View style={styles.hero}>
        <Logo size={112} />
        <Text style={styles.brand}>{t('appName')}</Text>
        <Text style={styles.tagline}>{t('tagline')}</Text>
      </View>
      <View style={styles.panel}>
        <Row style={{ justifyContent: 'center', marginBottom: space(3) }}>
          <Chip label="English" selected={lang === 'en'} onPress={() => setLang('en')} />
          <Chip label="हिंदी" selected={lang === 'hi'} onPress={() => setLang('hi')} testID="lang-hi" />
        </Row>
        {cfg.googleWebClientId ? (
          <Button title={t('signInGoogle')} onPress={() => run(auth.signInWithGoogle)} loading={busy} testID="google-sign-in" />
        ) : null}
        {showDemo ? (
          <View style={{ marginTop: space(3) }}>
            <Button title={t('tryDemo')} onPress={() => run(auth.signInDemo)} loading={busy} testID="demo-sign-in" />
            <Text style={[type.small, { textAlign: 'center', marginTop: space(2) }]}>{t('demoNote')}</Text>
          </View>
        ) : null}
        {showDevEmail ? (
          <View style={{ marginTop: space(3) }}>
            <Field label={t('email')} value={email} onChangeText={setEmail} autoCapitalize="none" keyboardType="email-address" testID="dev-email" />
            <Button title={t('signInDev')} variant="secondary" onPress={() => run(() => auth.signInDev(email.trim()))} disabled={!email.includes('@')} loading={busy} testID="dev-sign-in" />
          </View>
        ) : null}
        {error ? <Banner tone="danger" text={error} /> : null}
        <Text style={[type.small, { textAlign: 'center', marginTop: space(3) }]}>{t('signInNote')}</Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.indigo, justifyContent: 'space-between' },
  hero: { alignItems: 'center', paddingHorizontal: space(6) },
  brand: { fontSize: 40, fontWeight: '800', color: '#fff', marginTop: space(4), letterSpacing: 1 },
  tagline: { fontSize: 16, color: '#E3DDF7', marginTop: space(2), textAlign: 'center' },
  panel: { backgroundColor: colors.cream, marginHorizontal: space(4), borderRadius: 24, padding: space(5) },
});
