import React from 'react';
import { Text } from 'react-native';
import { NavigationContainer, DefaultTheme } from '@react-navigation/native';
import { createNativeStackNavigator, type NativeStackScreenProps } from '@react-navigation/native-stack';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { useAuth } from './auth/Auth';
import { Loading } from './components/ui';
import { useI18n } from './i18n/I18n';
import { colors } from './theme';
import { SignInScreen } from './screens/SignInScreen';
import { KundaliListScreen } from './screens/KundaliListScreen';
import { KundaliFormScreen } from './screens/KundaliFormScreen';
import { KundaliDetailScreen } from './screens/KundaliDetailScreen';
import { AstrologersScreen } from './screens/AstrologersScreen';
import { AstrologerScreen } from './screens/AstrologerScreen';
import { BookingsScreen } from './screens/BookingsScreen';
import { ChatScreen } from './screens/ChatScreen';
import { ProfileScreen } from './screens/ProfileScreen';
import { AstrologerDashboardScreen } from './screens/AstrologerDashboardScreen';
import { ModerationScreen } from './screens/ModerationScreen';

export type RootStack = {
  Tabs: undefined;
  KundaliForm: undefined;
  KundaliDetail: { id: string };
  Astrologer: { id: string };
  Chat: { bookingId: string; title: string; status: string; asAstrologer?: boolean };
  AstrologerDashboard: undefined;
  Moderation: undefined;
};
export type Tabs = { Kundalis: undefined; Astrologers: undefined; Bookings: undefined; Profile: undefined };
export type ScreenProps<K extends keyof RootStack> = NativeStackScreenProps<RootStack, K>;

const Stack = createNativeStackNavigator<RootStack>();
const Tab = createBottomTabNavigator<Tabs>();

const theme = { ...DefaultTheme, colors: { ...DefaultTheme.colors, background: colors.cream, primary: colors.indigo, card: '#fff', text: colors.ink } };

const ICONS: Record<keyof Tabs, string> = { Kundalis: '✦', Astrologers: '☾', Bookings: '◷', Profile: '◉' };

function TabsNav(): React.JSX.Element {
  const { t } = useI18n();
  return (
    <Tab.Navigator
      screenOptions={({ route }) => ({
        headerStyle: { backgroundColor: colors.indigo },
        headerTintColor: '#fff',
        headerTitleStyle: { fontWeight: '700' },
        tabBarActiveTintColor: colors.indigo,
        tabBarInactiveTintColor: colors.muted,
        tabBarLabelStyle: { fontSize: 12, fontWeight: '600' },
        tabBarIcon: ({ color }) => <Text style={{ color, fontSize: 18 }}>{ICONS[route.name]}</Text>,
      })}
    >
      <Tab.Screen name="Kundalis" component={KundaliListScreen} options={{ title: t('myKundalis'), tabBarLabel: t('tabKundali'), tabBarButtonTestID: 'tab-kundali' }} />
      <Tab.Screen name="Astrologers" component={AstrologersScreen} options={{ title: t('astrologers'), tabBarLabel: t('tabAstrologers'), tabBarButtonTestID: 'tab-astrologers' }} />
      <Tab.Screen name="Bookings" component={BookingsScreen} options={{ title: t('myBookings'), tabBarLabel: t('tabBookings'), tabBarButtonTestID: 'tab-bookings' }} />
      <Tab.Screen name="Profile" component={ProfileScreen} options={{ title: t('profile'), tabBarLabel: t('tabProfile'), tabBarButtonTestID: 'tab-profile' }} />
    </Tab.Navigator>
  );
}

export function RootNavigator(): React.JSX.Element {
  const { user, ready } = useAuth();
  const { t } = useI18n();
  if (!ready) return <Loading />;
  if (!user) return <SignInScreen />;
  const header = { headerStyle: { backgroundColor: colors.indigo }, headerTintColor: '#fff', headerTitleStyle: { fontWeight: '700' as const } };
  return (
    <NavigationContainer theme={theme}>
      <Stack.Navigator screenOptions={header}>
        <Stack.Screen name="Tabs" component={TabsNav} options={{ headerShown: false }} />
        <Stack.Screen name="KundaliForm" component={KundaliFormScreen} options={{ title: t('newKundali') }} />
        <Stack.Screen name="KundaliDetail" component={KundaliDetailScreen} options={{ title: t('tabKundali') }} />
        <Stack.Screen name="Astrologer" component={AstrologerScreen} options={{ title: t('astrologers') }} />
        <Stack.Screen name="Chat" component={ChatScreen} options={({ route }) => ({ title: route.params.title })} />
        <Stack.Screen name="AstrologerDashboard" component={AstrologerDashboardScreen} options={{ title: t('astrologerDashboard') }} />
        <Stack.Screen name="Moderation" component={ModerationScreen} options={{ title: t('moderation') }} />
      </Stack.Navigator>
    </NavigationContainer>
  );
}
