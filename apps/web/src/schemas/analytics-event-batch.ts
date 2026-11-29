import { z } from 'zod';
import { analyticsEventRequestSchema } from './analytics-event';

export const MAX_ANALYTICS_EVENT_BATCH_SIZE = 20;

export const analyticsEventBatchRequestSchema = z.strictObject({
  events: z
    .array(analyticsEventRequestSchema)
    .min(1)
    .max(MAX_ANALYTICS_EVENT_BATCH_SIZE),
});

export type AnalyticsEventBatchRequest = z.infer<
  typeof analyticsEventBatchRequestSchema
>;
