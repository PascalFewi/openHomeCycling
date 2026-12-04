/** Display helpers: numbers in the rider's language and units. Everything is metric inside. */
import type { Units } from '@ohc/core';

const M_PER_MILE = 1609.344;
const M_PER_FOOT = 0.3048;
const KG_PER_POUND = 0.45359237;

export interface Formatters {
  units: Units;
  number: (value: number, digits?: number) => string;
  percent: (fraction: number, digits?: number) => string;
  /** Kilometres or miles, without the unit. */
  distance: (metres: number, digits?: number) => string;
  distanceUnit: string;
  /** With the unit, for a text. */
  distanceText: (metres: number, digits?: number) => string;
  /** A short way ahead with its unit: metres or feet, rounded, and kilometres or miles beyond. */
  ahead: (metres: number) => string;
  speed: (metresPerSecond: number) => string;
  speedUnit: string;
  /** Metres or feet, without the unit. */
  height: (metres: number) => string;
  heightUnit: string;
  heightText: (metres: number) => string;
  weightUnit: string;
  toWeight: (kg: number) => number;
  fromWeight: (value: number) => number;
  date: (date: Date) => string;
  dateTime: (date: Date) => string;
}

function create(locale: string, units: Units): Formatters {
  const formats = new Map<number, Intl.NumberFormat>();
  const number = (value: number, digits = 0): string => {
    let format = formats.get(digits);
    if (!format) {
      format = new Intl.NumberFormat(locale, {
        minimumFractionDigits: digits,
        maximumFractionDigits: digits,
        useGrouping: false,
        signDisplay: 'negative', // no "-0.0"
      });
      formats.set(digits, format);
    }
    return format.format(value);
  };
  const imperial = units === 'imperial';
  const distanceUnit = imperial ? 'mi' : 'km';
  const heightUnit = imperial ? 'ft' : 'm';
  const distance = (metres: number, digits = 1) =>
    number(metres / (imperial ? M_PER_MILE : 1000), digits);
  const height = (metres: number) => number(imperial ? metres / M_PER_FOOT : metres);
  const distanceText = (metres: number, digits = 1) =>
    `${distance(metres, digits)} ${distanceUnit}`;
  return {
    units,
    number,
    percent: (fraction, digits = 1) => number(fraction * 100, digits),
    distance,
    distanceUnit,
    distanceText,
    ahead: (metres) => {
      if (!imperial) {
        return metres >= 1000 ? distanceText(metres) : `${number(Math.round(metres / 10) * 10)} m`;
      }
      const feet = metres / M_PER_FOOT;
      return feet >= 1000 ? distanceText(metres) : `${number(Math.round(feet / 20) * 20)} ft`;
    },
    speed: (mps) => number((mps * 3600) / (imperial ? M_PER_MILE : 1000), 1),
    speedUnit: imperial ? 'mph' : 'km/h',
    height,
    heightUnit,
    heightText: (metres) => `${height(metres)} ${heightUnit}`,
    weightUnit: imperial ? 'lb' : 'kg',
    // Rounded so that a weight typed in pounds comes back as it was typed.
    toWeight: (kg) => (imperial ? Math.round((kg / KG_PER_POUND) * 10) / 10 : kg),
    fromWeight: (value) => (imperial ? Math.round(value * KG_PER_POUND * 100) / 100 : value),
    date: (date) => date.toLocaleDateString(locale),
    dateTime: (date) => date.toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short' }),
  };
}

const known = new Map<string, Formatters>();

export function formatters(locale: string, units: Units): Formatters {
  const key = `${locale}/${units}`;
  let found = known.get(key);
  if (!found) known.set(key, (found = create(locale, units)));
  return found;
}

export function clock(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return h > 0
    ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
    : `${m}:${String(s).padStart(2, '0')}`;
}

/** Parse "1:30", "1:02:03" or "90" into seconds. Null if it is not a duration. */
export function parseDuration(text: string): number | null {
  const parts = text.trim().split(':');
  if (parts.length > 3 || parts.some((p) => !/^\d+$/.test(p))) return null;
  return parts.reduce((total, part) => total * 60 + Number(part), 0);
}
