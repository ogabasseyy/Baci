import { expect, it } from 'vitest';
import { rankProjectionPolling } from './rank-projection-polling';

it('gives the projector and coordinator the same finite settlement window', () => {
  expect(rankProjectionPolling.fastAfterEventMs).toBe(120_000);
  expect(rankProjectionPolling.settlementWindowMs).toBe(86_400_000);
});
