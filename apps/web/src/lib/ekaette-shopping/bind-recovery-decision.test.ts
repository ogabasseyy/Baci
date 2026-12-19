import { expect, it } from 'vitest';
import { shoppingBrief } from '@/lib/ekaette-shopping/shopping-evidence';
import { recoveryCandidates, recoveryScope } from './bind-recovery-decision';

it('binds storage to its own model without relying on returned display order', () => {
  const brief = shoppingBrief(
    'Compare iPhone 13 128GB and iPhone 14 256GB',
    'NGN'
  );
  expect(recoveryCandidates(brief)).toMatchObject([
    { model: 'iphone 13', storage: [128] },
    { model: 'iphone 14', storage: [256] },
  ]);
  expect(
    recoveryScope(brief, {
      version: 1,
      budget: null,
      targets: [],
      coaching: { category: 'laptops', priority: null },
    }).compatible
  ).toBe(false);
});
