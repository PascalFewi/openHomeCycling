import { expect, test } from 'vitest';
import { clock, parseDuration } from './format.ts';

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
