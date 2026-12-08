import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { NativePlatform } from '../platform/native';
import { STRINGS, type Lang, type StringKey } from './strings';

interface I18nValue {
  lang: Lang;
  setLang(l: Lang): void;
  t(key: StringKey, vars?: Record<string, string | number>): string;
}

const Ctx = createContext<I18nValue | null>(null);

export function I18nProvider({ children }: { children: React.ReactNode }): React.JSX.Element {
  const [lang, setLangState] = useState<Lang>('en');
  useEffect(() => {
    NativePlatform.getPref('lang')
      .then((v) => {
        if (v === 'en' || v === 'hi') setLangState(v);
      })
      .catch(() => undefined);
  }, []);
  const setLang = useCallback((l: Lang) => {
    setLangState(l);
    NativePlatform.setPref('lang', l).catch(() => undefined);
  }, []);
  const value = useMemo<I18nValue>(
    () => ({
      lang,
      setLang,
      t: (key, vars) => {
        let s = STRINGS[lang][key];
        if (vars) for (const [k, v] of Object.entries(vars)) s = s.replace(`{${k}}`, String(v));
        return s;
      },
    }),
    [lang, setLang],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useI18n(): I18nValue {
  const v = useContext(Ctx);
  if (!v) throw new Error('I18nProvider missing');
  return v;
}
