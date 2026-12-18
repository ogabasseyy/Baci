import { expect, it } from 'vitest';
import { giftCardWebhookConfigSchema } from './gift-card-webhook-config';

it('requires a separate CA certificate for the webhook session pooler', () => {
  const config = {
    databaseUrl: 'postgresql://database.example/postgres',
    petrockUrl: 'https://api.petrock.biz/api/reseller/v1',
    petrockToken: 'fixture',
    evidenceKey: 'a'.repeat(64),
  };
  expect(giftCardWebhookConfigSchema.safeParse(config).success).toBe(false);
  expect(
    giftCardWebhookConfigSchema.safeParse({
      ...config,
      databaseCa: 'untrusted',
    }).success
  ).toBe(false);
  expect(
    giftCardWebhookConfigSchema.safeParse({
      ...config,
      databaseCa:
        '-----BEGIN CERTIFICATE-----\nfixture\n-----END CERTIFICATE-----',
    }).success
  ).toBe(true);
});
