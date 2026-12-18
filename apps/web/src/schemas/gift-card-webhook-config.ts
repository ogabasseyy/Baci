import { z } from 'zod';
import { giftCardWorkerConfigSchema } from './gift-card-worker-config';

export const giftCardWebhookConfigSchema = giftCardWorkerConfigSchema.extend({
  databaseCa: z.string().trim().startsWith('-----BEGIN CERTIFICATE-----'),
});
