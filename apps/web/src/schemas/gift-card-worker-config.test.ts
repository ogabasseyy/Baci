import { expect, it } from 'vitest';
import { giftCardWorkerConfigSchema } from './gift-card-worker-config';

const config = {
  databaseUrl: 'postgresql://database.example/postgres',
  petrockUrl: 'https://api.petrock.biz/api/reseller/v1',
  petrockToken: 'fixture',
  evidenceKey: 'a'.repeat(64),
};

it('requires authenticated Petrock HTTPS and a 32-byte evidence key', () => {
  expect(giftCardWorkerConfigSchema.safeParse(config).success).toBe(true);
  expect(
    giftCardWorkerConfigSchema.safeParse({
      ...config,
      petrockUrl: 'https://petrock.biz.example',
    }).success
  ).toBe(false);
  expect(
    giftCardWorkerConfigSchema.safeParse({
      ...config,
      evidenceKey: 'a'.repeat(63),
    }).success
  ).toBe(false);
});
