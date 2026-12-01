import { expect, test } from 'vitest';
import { packageName } from './index.ts';

// Proves the test runner and TypeScript resolution work in CI. Replaced by real engine tests in M1.
test('package is importable', () => {
  expect(packageName).toBe('@ohc/core');
});
