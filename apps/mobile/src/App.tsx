import React, { useEffect, useRef, useState } from 'react';
import { Modal, StatusBar, StyleSheet, Text, View } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { AuthProvider } from './auth/Auth';
import { registerFakePrompt, type FakeChoice } from './billing/billing';
import { Button } from './components/ui';
import { I18nProvider, useI18n } from './i18n/I18n';
import { RootNavigator } from './navigation';
import { appConfig } from './platform/native';
import { colors, space, type } from './theme';

/** Local-QA replacement for the Google Play purchase sheet (only in builds with billingMode=fake). */
function FakePlaySheet(): React.JSX.Element | null {
  const { t } = useI18n();
  const [price, setPrice] = useState<string | null>(null);
  const resolver = useRef<((c: FakeChoice) => void) | null>(null);
  useEffect(() => {
    if (appConfig().billingMode !== 'fake') return;
    registerFakePrompt(
      (p) =>
        new Promise<FakeChoice>((resolve) => {
          resolver.current = resolve;
          setPrice(p);
        }),
    );
    return () => registerFakePrompt(null);
  }, []);
  const choose = (c: FakeChoice) => {
    resolver.current?.(c);
    resolver.current = null;
    setPrice(null);
  };
  if (appConfig().billingMode !== 'fake') return null;
  return (
    <Modal visible={price !== null} transparent animationType="slide" onRequestClose={() => choose('cancel')}>
      <View style={styles.backdrop}>
        <View style={styles.sheet} testID="fake-play-sheet">
          <Text style={styles.badge}>{t('testBilling')}</Text>
          <Text style={type.title}>{t('fakeSheetTitle')}</Text>
          <Text style={[type.body, { marginVertical: space(2) }]}>kundali_pdf_export · {price}</Text>
          <Button title={t('fakePay')} onPress={() => choose('pay')} testID="fake-pay" />
          <Button title={t('fakePending')} variant="secondary" onPress={() => choose('pending')} testID="fake-pending" />
          <Button title={t('cancel')} variant="ghost" onPress={() => choose('cancel')} testID="fake-cancel" />
        </View>
      </View>
    </Modal>
  );
}

export default function App(): React.JSX.Element {
  return (
    <SafeAreaProvider>
      <StatusBar barStyle="light-content" />
      <I18nProvider>
        <AuthProvider>
          <RootNavigator />
          <FakePlaySheet />
        </AuthProvider>
      </I18nProvider>
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.5)', justifyContent: 'flex-end' },
  sheet: { backgroundColor: '#fff', borderTopLeftRadius: 20, borderTopRightRadius: 20, padding: space(5), paddingBottom: space(8) },
  badge: { color: colors.indigoDeep, backgroundColor: '#FFD98A', alignSelf: 'flex-start', paddingHorizontal: 8, paddingVertical: 2, borderRadius: 6, fontSize: 11, fontWeight: '700', marginBottom: space(2) },
});
