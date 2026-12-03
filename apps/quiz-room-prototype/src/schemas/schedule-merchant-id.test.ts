import { expect, it } from 'vitest';
import { scheduleMerchantIdSchema } from './schedule-merchant-id';

it('accepts merchant UUIDs and rejects malformed alias keys', () => {
  expect(
    scheduleMerchantIdSchema.parse(' 22222222-2222-4222-8222-222222222222 ')
  ).toBe('22222222-2222-4222-8222-222222222222');
  expect(scheduleMerchantIdSchema.safeParse('store:key').success).toBe(false);
});
