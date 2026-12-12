import { z } from 'zod';

const continuationValue = z.string().min(1).max(4096);
export const builderContinuationSchema = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.enum(['callback', 'existing', 'cancel']),
    value: continuationValue,
  }),
  z.strictObject({
    kind: z.literal('onboarding-callback'),
    value: continuationValue,
    intent: continuationValue,
  }),
]);
export type BuilderContinuation = z.infer<typeof builderContinuationSchema>;
