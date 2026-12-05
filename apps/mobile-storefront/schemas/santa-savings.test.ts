import { expect, it } from '@jest/globals';
import { santaCampaignSchema, santaLetterReceiptSchema } from './santa-savings';

const plan = {
  goalId: '40000000-0000-4000-8000-000000000001',
  device: 'Synthetic device',
  devicePrice: 100.01,
  targetPercent: 80,
  saved: 80.01,
  target: 80.01,
  canWrite: true,
  requiresGoodDeed: true,
  decision: null,
  verifiedAmount: null,
};
const campaign = {
  phase: 'open',
  plan,
  autoDebitEnabled: false,
  opensOn: '2026-12-07',
  today: '2026-12-07',
  deadline: '2026-12-25',
};

it('parses the server plan and refuses an unsupported target percentage', () => {
  expect(santaCampaignSchema.parse(campaign)).toEqual(campaign);
  expect(
    santaCampaignSchema.safeParse({
      ...campaign,
      plan: { ...plan, targetPercent: 81 },
    }).success
  ).toBe(false);
});

it('validates the server opening date while accepting older campaign responses', () => {
  expect(
    santaCampaignSchema.safeParse({ ...campaign, opensOn: '2026-02-31' })
      .success
  ).toBe(false);
  expect(
    santaCampaignSchema.safeParse({ ...campaign, opensOn: undefined }).success
  ).toBe(true);
});

it.each([
  'opensAt',
  'closesAt',
] as const)('preserves the exact server %s and requires an explicit offset', (field) => {
  const exact = '2026-12-25T11:00:00+00:00';
  expect(
    santaCampaignSchema.parse({ ...campaign, [field]: exact })
  ).toHaveProperty(field, exact);
  expect(
    santaCampaignSchema.safeParse({
      ...campaign,
      [field]: '2026-12-25T11:00:00',
    }).success
  ).toBe(false);
});

it.each([
  'active',
  'paused',
  'completed',
  'cancelled',
  'spent',
])('preserves the savings goal status %s from the server', (goalStatus) => {
  expect(
    santaCampaignSchema.parse({ ...campaign, plan: { ...plan, goalStatus } })
      .plan
  ).toHaveProperty('goalStatus', goalStatus);
});

it('rejects an unsupported savings goal status', () => {
  expect(
    santaCampaignSchema.safeParse({
      ...campaign,
      plan: { ...plan, goalStatus: 'unknown' },
    }).success
  ).toBe(false);
});

it('preserves the receipt verdict and rejects a negative verified amount', () => {
  const receipt = {
    decision: 'approved',
    verifiedAmount: 95.01,
    alreadySubmitted: true,
  };
  expect(santaLetterReceiptSchema.parse(receipt)).toEqual(receipt);
  expect(
    santaLetterReceiptSchema.safeParse({ ...receipt, verifiedAmount: -1 })
      .success
  ).toBe(false);
});
