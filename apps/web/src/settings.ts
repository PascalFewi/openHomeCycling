import { useCallback, useState } from 'react';

export interface Settings {
  riderMassKg: number;
  bikeMassKg: number;
  /** Functional threshold power in watts; workouts in % of FTP are scaled by it. */
  ftpW: number;
  /** Share of the road gradient the trainer applies, 0 to 1. */
  trainerDifficulty: number;
  /** Steepest gradient sent to the trainer, as a fraction. */
  maxTrainerGrade: number;
}

export const DEFAULT_SETTINGS: Settings = {
  riderMassKg: 75,
  bikeMassKg: 9,
  ftpW: 200,
  trainerDifficulty: 0.5,
  maxTrainerGrade: 0.15,
};

const KEY = 'ohc.settings.v1';

/** Only keep values that are numbers within sensible limits; fall back to defaults otherwise. */
export function sanitizeSettings(value: unknown): Settings {
  const input =
    typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
  const pick = (key: keyof Settings, min: number, max: number) => {
    const v = input[key];
    return typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max
      ? v
      : DEFAULT_SETTINGS[key];
  };
  return {
    riderMassKg: pick('riderMassKg', 30, 200),
    bikeMassKg: pick('bikeMassKg', 3, 30),
    ftpW: pick('ftpW', 50, 700),
    trainerDifficulty: pick('trainerDifficulty', 0, 1),
    maxTrainerGrade: pick('maxTrainerGrade', 0.02, 0.25),
  };
}

function load(): Settings {
  try {
    return sanitizeSettings(JSON.parse(localStorage.getItem(KEY) ?? 'null'));
  } catch {
    return DEFAULT_SETTINGS;
  }
}

export function useSettings(): [Settings, (change: Partial<Settings>) => void] {
  const [settings, setSettings] = useState(load);
  const update = useCallback((change: Partial<Settings>) => {
    setSettings((previous) => {
      const next = sanitizeSettings({ ...previous, ...change });
      try {
        localStorage.setItem(KEY, JSON.stringify(next));
      } catch {
        // Private browsing can refuse storage; the settings still apply for this visit.
      }
      return next;
    });
  }, []);
  return [settings, update];
}
