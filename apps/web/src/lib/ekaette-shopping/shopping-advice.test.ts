import { expect, it } from 'vitest';
import { advice, missingFeature } from './shopping-advice';

it('only accepts a typed handover from the private worker', () => {
  const transfer = { action: 'handoff', subject: null, priority: null };
  expect(advice.parse(transfer)).toEqual(transfer);
  expect(
    advice.safeParse({ ...transfer, transcript: 'a private message' }).success
  ).toBe(false);
  expect(advice.safeParse({ ...transfer, action: 'unknown' }).success).toBe(
    false
  );
});
it('a research topic can be known without a ranking priority', () => {
  expect(missingFeature({ action: 'technical' })).toBe(true);
  expect(missingFeature({ action: 'technical', topic: 'nfc' })).toBe(false);
  expect(missingFeature({ action: 'price' })).toBe(false);
});
