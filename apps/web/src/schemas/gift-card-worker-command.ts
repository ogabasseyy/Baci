import { z } from 'zod';
import { giftCardWorkerConfigSchema } from './gift-card-worker-config';

export const giftCardWorkerCommandSchema = giftCardWorkerConfigSchema.extend({
  mode: z.enum(['submit', 'poll']),
  orderId: z.uuid(),
  feedbackUrl: z.url({ protocol: /^https$/ }),
});
