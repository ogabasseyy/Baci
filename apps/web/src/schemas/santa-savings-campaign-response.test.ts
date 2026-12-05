import { expect, it } from 'vitest';
import { santaSavingsCampaignResponseSchema } from './santa-savings-campaign-response';

const plan = {
  goalId: '10000000-0000-4000-8000-000000000001',
  goalStatus: 'active',
  device: 'Synthetic phone',
  devicePrice: 100.01,
  targetPercent: 80,
  saved: 90.01,
  target: 80.01,
  canWrite: false,
  requiresGoodDeed: true,
  decision: 'review',
  verifiedAmount: 90.01,
};
const campaign = {
  phase: 'open',
  plan,
  autoDebitEnabled: false,
  opensOn: '2026-12-07',
  deadline: '2026-12-25',
  today: '2026-12-15',
};
const exactTimes = {
  opensAt: '2026-12-06T23:00:00+00:00',
  closesAt: '2026-12-25T23:00:00+00:00',
};

it('preserves public fields and strips extra campaign and plan fields', () => {
  expect(
    santaSavingsCampaignResponseSchema.parse({
      ...campaign,
      ...exactTimes,
      merchantId: 'private',
      plan: { ...plan, customerId: 'private', letter: 'private' },
    })
  ).toEqual({ ...campaign, ...exactTimes });
});

it('preserves legacy Lagos dates and the exact disabled payload', () => {
  expect(santaSavingsCampaignResponseSchema.parse(campaign)).toEqual(campaign);
  expect(
    santaSavingsCampaignResponseSchema.parse({
      phase: 'disabled',
      plan: null,
      internalReason: 'private',
    })
  ).toEqual({ phase: 'disabled', plan: null });
});

it.each([
  { phase: 'running' },
  { phase: 'disabled' },
  { opensOn: '2026-02-31' },
  { deadline: '25-12-2026' },
  { today: null },
  { opensAt: '2026-12-06T23:00:00' },
  { closesAt: 1798239600000 },
  { autoDebitEnabled: 'false' },
])('rejects invalid campaign fields (%j)', (change) => {
  expect(
    santaSavingsCampaignResponseSchema.safeParse({ ...campaign, ...change })
      .success
  ).toBe(false);
});

it.each([
  { goalId: 'not-a-uuid' },
  { goalStatus: 'unknown' },
  { device: { internalName: 'private' } },
  { devicePrice: '100.01' },
  { targetPercent: 81 },
  { saved: -1 },
  { target: 0 },
  { canWrite: 0 },
  { requiresGoodDeed: 'true' },
  { decision: 'pending' },
  { verifiedAmount: -1 },
])('rejects invalid plan fields (%j)', (change) => {
  expect(
    santaSavingsCampaignResponseSchema.safeParse({
      ...campaign,
      plan: { ...plan, ...change },
    }).success
  ).toBe(false);
});
