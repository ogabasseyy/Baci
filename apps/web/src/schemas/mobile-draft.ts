import { z } from 'zod';

const revision = z.object({
  merchantId: z.uuid(),
  version: z.int().positive(),
});
const title = z
  .string()
  .trim()
  .min(1)
  .max(180)
  .regex(/^[^<>{}\r\n]+$/);
export const mobileDraftInput = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('inspect'), merchantId: z.uuid() }),
  z.strictObject({
    ...revision.shape,
    action: z.literal('preview'),
    title: title.optional(),
  }),
  z.strictObject({
    ...revision.shape,
    action: z.literal('save'),
    title,
    requestId: z.uuid(),
  }),
]);
