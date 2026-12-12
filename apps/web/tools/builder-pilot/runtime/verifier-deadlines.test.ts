import { expect, it } from 'vitest';
import { pilotVerifierDeadlines } from './verifier-deadlines';

it('covers the serial verifier matrix, preserving capture limits and client settlement margin', () => {
  const matrixUpperBound = (2 + 1 + 2 * 3 * 2 + 2) * 75_000;
  expect(pilotVerifierDeadlines.build.server).toBeGreaterThan(matrixUpperBound);
  expect(pilotVerifierDeadlines.build.client).toBeGreaterThan(
    pilotVerifierDeadlines.build.server
  );
  expect(pilotVerifierDeadlines.capture).toEqual({
    server: 290_000,
    client: 300_000,
  });
});
