import { expect, it } from 'vitest';
import { generateTrackedOrderTimeline } from './tracked-order-timeline';

const order = {
  created_at: '2026-12-11T12:00:00.000Z',
  updated_at: '2026-12-11T12:00:00.000Z',
  payment_status: 'failed',
  payment_method: 'pod',
};

it('shows creation and payment failure for a failed pay-on-delivery attempt', () => {
  const timeline = generateTrackedOrderTimeline(order, 'payment_failed');

  expect(timeline.map((event) => event.title)).toEqual([
    'Order Created',
    'Payment Failed',
  ]);
});
