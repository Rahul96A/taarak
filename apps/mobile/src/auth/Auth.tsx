import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { AppState } from 'react-native';
import { api } from '../api/client';
import type { User } from '../api/types';
import { recoverPurchases } from '../billing/billing';
import { appConfig, NativeFiles, NativePlatform } from '../platform/native';

interface AuthValue {
  user: User | null;
  ready: boolean;
  /** Bumped when purchases recovered in the background change a report's state. */
  purchasesVersion: number;
  signInWithGoogle(): Promise<void>;
  signInDev(email: string): Promise<void>;
  signInDemo(): Promise<void>;
  signOut(): Promise<void>;
  reloadUser(): Promise<void>;
  deleteAccount(): Promise<void>;
  recover(): Promise<void>;
}

const Ctx = createContext<AuthValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }): React.JSX.Element {
  const [user, setUser] = useState<User | null>(null);
  const [ready, setReady] = useState(false);
  const [purchasesVersion, setPurchasesVersion] = useState(0);

  const recover = useCallback(async () => {
    const r = await recoverPurchases();
    if (r.size > 0) setPurchasesVersion((v) => v + 1);
  }, []);

  useEffect(() => api.onSessionChange((u) => setUser(u)), []);

  useEffect(() => {
    api
      .restore()
      .then((u) => {
        setUser(u);
        if (u) void recover();
      })
      .finally(() => setReady(true));
  }, [recover]);

  // Re-check unconsumed or pending purchases whenever the app returns to the foreground.
  useEffect(() => {
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active' && user) void recover();
    });
    return () => sub.remove();
  }, [user, recover]);

  const value = useMemo<AuthValue>(
    () => ({
      user,
      ready,
      purchasesVersion,
      async signInWithGoogle() {
        const idToken = await NativePlatform.googleSignIn(appConfig().googleWebClientId);
        const s = await api.googleSignIn(idToken);
        await api.adoptSession(s);
        setUser(s.user);
        void recover();
      },
      async signInDev(email: string) {
        const s = await api.devSignIn(email);
        await api.adoptSession(s);
        setUser(s.user);
        void recover();
      },
      async signInDemo() {
        const s = await api.demoSignIn();
        await api.adoptSession(s);
        setUser(s.user);
        void recover();
      },
      async signOut() {
        await api.signOut();
        await NativeFiles.deleteAll().catch(() => undefined);
        await NativePlatform.googleSignOut().catch(() => undefined);
        setUser(null);
      },
      async reloadUser() {
        const me = await api.me();
        setUser(me.user);
      },
      async deleteAccount() {
        await api.deleteAccount();
        await NativeFiles.deleteAll().catch(() => undefined);
        await api.clear();
        await NativePlatform.googleSignOut().catch(() => undefined);
        setUser(null);
      },
      recover,
    }),
    [user, ready, purchasesVersion, recover],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useAuth(): AuthValue {
  const v = useContext(Ctx);
  if (!v) throw new Error('AuthProvider missing');
  return v;
}
