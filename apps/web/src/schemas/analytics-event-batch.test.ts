import { describe, expect, it } from 'vitest';
import {
  analyticsEventBatchRequestSchema,
  MAX_ANALYTICS_EVENT_BATCH_SIZE,
} from './analytics-event-batch';

const MERCHANT_ID = '019bbd89-8f5f-7f8c-a4fd-42b5d7e7a235';

describe('analyticsEventBatchRequestSchema', () => {
  it('accepts a bounded batch of valid analytics events', () => {
    const parsed = analyticsEventBatchRequestSchema.safeParse({
      events: [
        { event_type: 'page_view', merchant_id: MERCHANT_ID },
        { event_type: 'product_view', merchant_id: MERCHANT_ID },
      ],
    });
    expect(parsed.success).toBe(true);
  });

  it('rejects empty batches and batches exceeding the max size', () => {
    expect(
      analyticsEventBatchRequestSchema.safeParse({ events: [] }).success
    ).toBe(false);

    const oversized = Array.from(
      { length: MAX_ANALYTICS_EVENT_BATCH_SIZE + 1 },
      () => ({
        event_type: 'page_view',
        merchant_id: MERCHANT_ID,
      })
    );
    expect(
      analyticsEventBatchRequestSchema.safeParse({ events: oversized }).success
    ).toBe(false);
  });
});
