import { expect, it } from 'vitest';
import { deferredBatch } from './deferred-batch';

it('retains outstanding work without recording a send attempt', () => {
  expect(deferredBatch('campaign', 17)).toEqual({
    mode: 'batch',
    campaignId: 'campaign',
    attempted: 0,
    sent: 0,
    failed: 0,
    remainingEligible: 17,
    status: 'sending',
    quotaReached: true,
  });
});
