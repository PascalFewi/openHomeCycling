import type { Units } from '@ohc/core';
import { createContext, type ReactNode, useCallback, useContext, useMemo, useState } from 'react';
import { type Formatters, formatters } from '../format.ts';
import { en, type Messages } from './en.ts';
import { translateError } from './errors.ts';

export type { Messages } from './en.ts';

/** Each language in its own words, so everyone can find theirs. */
export const LANGUAGES = {
  en: 'English',
  de: 'Deutsch',
  fr: 'Français',
  it: 'Italiano',
} as const;
export type Language = keyof typeof LANGUAGES;

const isLanguage = (value: unknown): value is Language =>
  typeof value === 'string' && Object.hasOwn(LANGUAGES, value);

const KEY = 'ohc.language';

/** The language chosen here before, else the browser's first one the app has, else English. */
export function initialLanguage(): Language {
  try {
    const chosen = localStorage.getItem(KEY);
    if (isLanguage(chosen)) return chosen;
  } catch {
    // No storage: go by the browser's languages.
  }
  return pickLanguage(navigator.languages);
}

export function pickLanguage(preferred: readonly string[]): Language {
  return preferred.map((tag) => tag.toLowerCase().split('-')[0]).find(isLanguage) ?? 'en';
}

const SWISS: Record<Language, string> = { en: 'en-GB', de: 'de-CH', fr: 'fr-CH', it: 'it-CH' };

/** The locale for numbers and dates: the browser's regional variant if it has one. */
export function localeFor(language: Language, preferred: readonly string[]): string {
  return preferred.find((tag) => tag.toLowerCase().startsWith(`${language}-`)) ?? SWISS[language];
}

/** Non-breaking spaces where French typography puts a space before or after a sign. */
function keepFrenchSpaces<T>(value: T): T {
  if (typeof value === 'string') {
    return value.replace(/ (?=[:;!?%»])/g, ' ').replace(/« /g, '« ') as T;
  }
  if (typeof value === 'function') {
    return ((...args: unknown[]) =>
      keepFrenchSpaces((value as (...a: unknown[]) => string)(...args))) as T;
  }
  if (Array.isArray(value)) return value.map(keepFrenchSpaces) as T;
  return Object.fromEntries(
    Object.entries(value as object).map(([k, v]) => [k, keepFrenchSpaces(v)]),
  ) as T;
}

/** English comes with the app; the others are loaded when they are used. */
export async function loadMessages(language: Language): Promise<Messages> {
  switch (language) {
    case 'en':
      return en;
    case 'de':
      return (await import('./de.ts')).de;
    case 'fr':
      return keepFrenchSpaces((await import('./fr.ts')).fr);
    case 'it':
      return (await import('./it.ts')).it;
  }
}

interface LanguageState {
  language: Language;
  t: Messages;
  setLanguage: (language: Language) => void;
}

const LanguageContext = createContext<LanguageState>({
  language: 'en',
  t: en,
  setLanguage: () => undefined,
});

/** The rider's units; the app sets it from the settings. */
export const UnitsContext = createContext<Units>('metric');

export function LanguageProvider(props: {
  initial: { language: Language; t: Messages };
  children: ReactNode;
}) {
  const [state, setState] = useState(props.initial);
  const setLanguage = useCallback((language: Language) => {
    loadMessages(language).then(
      (t) => {
        setState({ language, t });
        document.documentElement.lang = language;
        try {
          localStorage.setItem(KEY, language);
        } catch {
          // Private browsing can refuse storage; the language still applies for this visit.
        }
      },
      (error: unknown) => console.warn(error), // Offline: stay in the language shown.
    );
  }, []);
  const value = useMemo(() => ({ ...state, setLanguage }), [state, setLanguage]);
  return <LanguageContext.Provider value={value}>{props.children}</LanguageContext.Provider>;
}

export interface I18n extends LanguageState {
  /** Numbers, units and dates the way the rider wants them. */
  f: Formatters;
  /** What to show for something that was thrown. */
  errorText: (error: unknown) => string;
}

export function useI18n(): I18n {
  const state = useContext(LanguageContext);
  const units = useContext(UnitsContext);
  return useMemo(
    () => ({
      ...state,
      f: formatters(localeFor(state.language, navigator.languages), units),
      errorText: (error: unknown) =>
        translateError(error instanceof Error ? error.message : String(error), state.t.errors),
    }),
    [state, units],
  );
}
