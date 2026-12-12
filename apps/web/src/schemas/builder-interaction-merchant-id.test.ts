import { expect, it } from 'vitest';
import { builderInteractionMerchantId } from './builder-interaction-merchant-id';

it('validates a completed enrollment merchant as a UUID', () => {
  const merchantId = '643a070c-5828-4f47-bccd-2f5ab1e680ba';
  expect(builderInteractionMerchantId.parse(merchantId)).toBe(merchantId);
  expect(
    builderInteractionMerchantId.safeParse('synthetic-store').success
  ).toBe(false);
  expect(builderInteractionMerchantId.safeParse(null).success).toBe(false);
});
