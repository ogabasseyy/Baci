import { expect, it } from 'vitest';
import { oxygenEligibilityActionTimeoutMs } from './oxygen-timeouts';

it('allows both cold logins, both eligibility reads and time to persist', () => {
  const coldAttemptMs = 30_000 + 40_000;
  const remainingMs = oxygenEligibilityActionTimeoutMs - 2 * coldAttemptMs;
  expect(remainingMs).toBeGreaterThanOrEqual(20_000);
});

it('expires within the workflow action route’s 300-second execution window', () => {
  expect(oxygenEligibilityActionTimeoutMs).toBeLessThan(300_000);
});
