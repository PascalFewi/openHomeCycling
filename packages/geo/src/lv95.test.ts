import { describe, expect, test } from 'vitest';
import { isInSwitzerland, lv95ToWgs84, wgs84ToLv95 } from './lv95.ts';

/**
 * Reference values from swisstopo's rigorous REFRAME service
 * (geodesy.geo.admin.ch/reframe/wgs84tolv95), queried 2026-12-02. The approximate formulas
 * promise better than 1 m inside Switzerland.
 */
const REFERENCE: [string, number, number, number, number][] = [
  ['Bern, old observatory', 46.95108, 7.43863, 2_599_999.811, 1_199_999.681],
  ['Ticino', 46.0, 8.0, 2_643_490.057, 1_094_426.572],
  ['Engadin', 46.5, 9.83, 2_783_545.428, 1_152_651.314],
  ['Geneva', 46.2, 6.14, 2_499_760.947, 1_117_336.087],
  ['Lower Engadin', 46.8, 10.45, 2_829_831.563, 1_187_615.297],
  ['Zürich', 47.37, 8.54, 2_683_186.279, 1_247_156.732],
];

describe('wgs84ToLv95', () => {
  test('matches the worked example in the swisstopo document', () => {
    const lat = 46 + 2 / 60 + 38.87 / 3600;
    const lon = 8 + 43 / 60 + 49.79 / 3600;
    const { e, n } = wgs84ToLv95(lat, lon);
    expect(e).toBeCloseTo(2_699_999.76, 1);
    expect(n).toBeCloseTo(1_099_999.97, 1);
  });

  test.each(REFERENCE)('is within 1 m of the rigorous result: %s', (_name, lat, lon, e, n) => {
    const result = wgs84ToLv95(lat, lon);
    expect(Math.hypot(result.e - e, result.n - n)).toBeLessThan(1);
  });
});

describe('lv95ToWgs84', () => {
  test.each(REFERENCE)('is within 1 m of the rigorous result: %s', (_name, lat, lon, e, n) => {
    const result = lv95ToWgs84(e, n);
    // Express the angular error as metres on the ground.
    const north = (result.lat - lat) * 111_200;
    const east = (result.lon - lon) * 111_200 * Math.cos((lat * Math.PI) / 180);
    expect(Math.hypot(north, east)).toBeLessThan(1);
  });

  test('round trip returns to the start within 1 mm', () => {
    for (const [, lat, lon] of REFERENCE) {
      const { e, n } = wgs84ToLv95(lat, lon);
      const back = lv95ToWgs84(e, n);
      const north = (back.lat - lat) * 111_200;
      const east = (back.lon - lon) * 111_200 * Math.cos((lat * Math.PI) / 180);
      expect(Math.hypot(north, east)).toBeLessThan(0.001);
    }
  });
});

describe('isInSwitzerland', () => {
  test('accepts Swiss points and rejects distant ones', () => {
    for (const [, lat, lon] of REFERENCE) expect(isInSwitzerland(wgs84ToLv95(lat, lon))).toBe(true);
    expect(isInSwitzerland(wgs84ToLv95(48.8566, 2.3522))).toBe(false); // Paris
    expect(isInSwitzerland(wgs84ToLv95(45.4642, 9.19))).toBe(false); // Milan
  });
});
