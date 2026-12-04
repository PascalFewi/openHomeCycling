import { describe, expect, test } from 'vitest';
import { clock, formatters, parseDuration } from './format.ts';

describe('metric', () => {
  const f = formatters('en-GB', 'metric');
  test('distances, speeds and heights', () => {
    expect(f.distanceText(12_345)).toBe('12.3 km');
    expect(f.distance(12_345, 2)).toBe('12.35');
    expect(f.speed(10)).toBe('36.0');
    expect(f.heightText(1948.4)).toBe('1948 m');
    expect(f.ahead(64)).toBe('60 m');
    expect(f.ahead(1440)).toBe('1.4 km');
  });
  test('no minus sign on nothing, no separators in thousands', () => {
    expect(f.percent(-0.0001)).toBe('0.0');
    expect(f.percent(-0.021)).toBe('-2.1');
    expect(f.number(12_345)).toBe('12345');
  });
  test('weights stay as they are', () => {
    expect(f.toWeight(74.5)).toBe(74.5);
    expect(f.fromWeight(74.5)).toBe(74.5);
  });
});

describe('imperial', () => {
  const f = formatters('en-GB', 'imperial');
  test('distances, speeds and heights', () => {
    expect(f.distanceText(16_093.44)).toBe('10.0 mi');
    expect(f.speed(10)).toBe('22.4');
    expect(f.heightText(1948)).toBe('6391 ft');
    expect(f.ahead(64)).toBe('200 ft');
    expect(f.ahead(1440)).toBe('0.9 mi');
  });
  test('a weight in pounds comes back as it was typed', () => {
    for (let lb = 66.5; lb <= 440; lb += 0.5) expect(f.toWeight(f.fromWeight(lb))).toBe(lb);
  });
});

test('the decimal sign follows the language', () => {
  expect(formatters('de-CH', 'metric').distance(1234)).toBe('1.2');
  expect(formatters('it-IT', 'metric').distance(1234)).toBe('1,2');
});

test.each([
  ['90', 90],
  ['1:30', 90],
  ['0:05', 5],
  ['1:02:03', 3723],
  [' 10:00 ', 600],
])('reads %s as %i seconds', (text, seconds) => {
  expect(parseDuration(text)).toBe(seconds);
});

test.each(['', 'abc', '1:', '1.5', '-1', '1:2:3:4'])('refuses "%s"', (text) => {
  expect(parseDuration(text)).toBeNull();
});

test('clock and parseDuration agree', () => {
  for (const seconds of [0, 59, 60, 3599, 3600, 7322]) {
    expect(parseDuration(clock(seconds))).toBe(seconds);
  }
});
