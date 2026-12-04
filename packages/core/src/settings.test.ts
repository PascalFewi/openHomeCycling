import { describe, expect, test } from 'vitest';
import { DEFAULT_SETTINGS, sanitizeSettings, SettingsError, validateSettings } from './settings.ts';

describe('sanitizeSettings', () => {
  test('keeps valid values and replaces the rest with defaults', () => {
    expect(sanitizeSettings({ ftpW: 250, riderMassKg: 'heavy', bikeMassKg: 99, extra: 1 })).toEqual(
      { ...DEFAULT_SETTINGS, ftpW: 250 },
    );
    expect(sanitizeSettings(null)).toEqual(DEFAULT_SETTINGS);
  });

  test('settings saved before maximum heart rate existed still load', () => {
    expect(sanitizeSettings({ ftpW: 260 }).maxHeartRateBpm).toBeNull();
    expect(sanitizeSettings({ maxHeartRateBpm: 185.4 }).maxHeartRateBpm).toBe(185);
  });
});

describe('units', () => {
  test('are metric unless imperial was chosen', () => {
    expect(sanitizeSettings({}).units).toBe('metric');
    expect(sanitizeSettings({ units: 'furlongs' }).units).toBe('metric');
    expect(sanitizeSettings({ units: 'imperial' }).units).toBe('imperial');
  });

  test('may be missing over the network, but not wrong', () => {
    const before: Record<string, unknown> = { ...DEFAULT_SETTINGS };
    delete before.units;
    expect(validateSettings(before)).toEqual(DEFAULT_SETTINGS);
    expect(() => validateSettings({ ...DEFAULT_SETTINGS, units: 'furlongs' })).toThrow(/units/);
  });
});

describe('validateSettings', () => {
  test('accepts a complete set and drops unknown fields', () => {
    const valid = { ...DEFAULT_SETTINGS, maxHeartRateBpm: 190 };
    expect(validateSettings({ ...valid, isAdmin: true })).toEqual(valid);
  });

  test('refuses a missing or out-of-range value', () => {
    const missing: Record<string, unknown> = { ...DEFAULT_SETTINGS };
    delete missing.ftpW;
    expect(() => validateSettings(missing)).toThrow('ftpW must be a number from 50 to 700');
    expect(() => validateSettings({ ...DEFAULT_SETTINGS, riderMassKg: 10 })).toThrow(SettingsError);
    expect(() => validateSettings({ ...DEFAULT_SETTINGS, maxHeartRateBpm: 300 })).toThrow(
      /maxHeartRateBpm/,
    );
    expect(() => validateSettings([])).toThrow(SettingsError);
  });
});
