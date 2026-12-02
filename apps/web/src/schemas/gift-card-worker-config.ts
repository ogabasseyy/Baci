import { z } from 'zod';

export const giftCardWorkerConfigSchema = z.object({
  databaseUrl: z.url({ protocol: /^postgres(?:ql)?$/ }),
  petrockUrl: z.url({ protocol: /^https$/, hostname: /(^|\.)petrock\.biz$/ }),
  petrockToken: z.string().min(1),
  evidenceKey: z.string().regex(/^[a-fA-F0-9]{64}$/),
});
