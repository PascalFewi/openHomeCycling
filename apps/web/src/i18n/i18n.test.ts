import { describe, expect, test } from 'vitest';
import { en } from './en.ts';
import { ERRORS, translateError } from './errors.ts';
import { LANGUAGES, type Language, loadMessages, localeFor, pickLanguage } from './index.tsx';

const OTHERS = (Object.keys(LANGUAGES) as Language[]).filter((l) => l !== 'en');

/** Every text of a language by its path; functions are called with recognisable arguments. */
function texts(value: unknown, path = ''): [string, string][] {
  if (typeof value === 'string') return [[path, value]];
  if (typeof value === 'function') {
    return [[path, (value as (...a: string[]) => string)('#0#', '#1#', '#2#')]];
  }
  return Object.entries(value as object).flatMap(([k, v]) => texts(v, path ? `${path}.${k}` : k));
}

describe.each(OTHERS)('%s', (language) => {
  test('uses the same values as the English texts', async () => {
    const translated = new Map(texts(await loadMessages(language)));
    const placeholders = (text: string) => [...new Set(text.match(/#\d#|\{\d\}/g) ?? [])].sort();
    for (const [path, english] of texts(en)) {
      // The plural ending of "minute{1}" has no counterpart.
      if (path === 'errors.tooManyAttempts') continue;
      expect([path, placeholders(translated.get(path)!)]).toEqual([path, placeholders(english)]);
    }
  });

  test('has no empty text and none with a forgotten space at the ends', async () => {
    for (const [path, text] of texts(await loadMessages(language))) {
      expect([path, text]).toEqual([path, text.trim()]);
      expect([path, text.length > 0]).toEqual([path, true]);
    }
  });

  test('translates every sentence', async () => {
    const translated = new Map(texts(await loadMessages(language)));
    const same = texts(en).filter(
      ([path, text]) => text.split(' ').length > 5 && translated.get(path) === text,
    );
    expect(same).toEqual([]);
  });
});

test('German is in Swiss spelling', async () => {
  for (const [, text] of texts(await loadMessages('de'))) expect(text).not.toContain('ß');
});

test('French keeps signs with their word', async () => {
  const fr = await loadMessages('fr');
  expect(fr.builder.notSaved('x')).toBe('Enregistrement impossible : x');
  expect(fr.common.imported('x')).toBe('« x » importé.');
});

test('the language follows the browser, then falls back to English', () => {
  expect(pickLanguage(['de-CH', 'en'])).toBe('de');
  expect(pickLanguage(['rm-CH', 'it-CH', 'de'])).toBe('it');
  expect(pickLanguage(['es', 'pt-BR'])).toBe('en');
  expect(localeFor('de', ['en-US', 'de-DE'])).toBe('de-DE');
  expect(localeFor('fr', ['fr'])).toBe('fr-CH');
});

describe('messages from the server and the packages', () => {
  // Their texts are recognised word for word, so a reworded one must be changed here too.
  const sources = Object.entries(
    import.meta.glob(
      [
        '../../../server/src/*.ts',
        '../../../../packages/*/src/**/*.ts',
        '../**/*.ts',
        '!../i18n/**',
        '!../**/*.test.ts',
        '!../../../server/src/*.test.ts',
        '!../../../../packages/*/src/**/*.test.ts',
      ],
      { query: '?raw', import: 'default', eager: true },
    ) as Record<string, string>,
  )
    .map(([, source]) => source)
    .join('\n')
    .replace(/' \+\n\s*'/g, '') // joined strings
    .replace(/\$\{[^{}]*\}/g, '{}');
  const tsx = Object.values(
    import.meta.glob('../*.tsx', { query: '?raw', import: 'default', eager: true }) as Record<
      string,
      string
    >,
  ).join('\n');

  test.each(Object.entries(ERRORS))('%s still exists', (_, text) => {
    expect((sources + tsx).includes(text.replace(/\{\d\}/g, '{}'))).toBe(true);
  });

  test('are translated with their values, also when counted', async () => {
    const { errors } = await loadMessages('de');
    expect(translateError('Wrong username or password.', errors)).toBe(
      'Benutzername oder Passwort ist falsch.',
    );
    expect(translateError('Too many attempts. Try again in 5 minutes.', errors)).toContain(
      'in 5 Min.',
    );
    expect(translateError('Ignored <a> inside <b> (3 times)', errors)).toBe(
      '<a> in <b> ignoriert (3 ×)',
    );
    expect(translateError('Ignored attribute Pace on <SteadyState>', errors)).toBe(
      'Attribut Pace bei <SteadyState> ignoriert',
    );
    expect(translateError('Something new', errors)).toBe('Something new');
  });

  test('come out unchanged in English', () => {
    expect(translateError('Too many attempts. Try again in 1 minute.', en.errors)).toBe(
      'Too many attempts. Try again in 1 minute.',
    );
  });
});
