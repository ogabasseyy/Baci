import { expect, it } from 'vitest';
import { giftCardWorkerCommandSchema } from './gift-card-worker-command';

it('accepts only the submit and poll commands for a UUID and HTTPS callback', () => {
  const config = {
    databaseUrl: 'postgresql://database.example/postgres',
    petrockUrl: 'https://api.petrock.biz/api/reseller/v1',
    petrockToken: 'fixture',
    evidenceKey: 'a'.repeat(64),
    orderId: 'e7d31ac0-c996-4a22-a362-fc9ba7177731',
    feedbackUrl: 'https://store.example/feedback',
    mode: 'poll',
  };
  expect(giftCardWorkerCommandSchema.safeParse(config).success).toBe(true);
  expect(
    giftCardWorkerCommandSchema.safeParse({ ...config, mode: 'retry' }).success
  ).toBe(false);
  expect(
    giftCardWorkerCommandSchema.safeParse({
      ...config,
      feedbackUrl: 'http://store.example/feedback',
    }).success
  ).toBe(false);
});
