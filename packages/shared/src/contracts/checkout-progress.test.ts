import { expect, it } from 'vitest';

it('reports a typed step without copying input fields and tolerates a broken sink', async () => {
  const { createCheckoutProgressTracker } = await import('./checkout-progress');
  const calls: unknown[] = [];
  const track = createCheckoutProgressTracker('web', (event, properties) => {
    calls.push([event, properties]);
    throw new Error('offline');
  });
  const details = {
    shipping: 0,
    email: 'private@example.com',
    address: 'private street',
  };
  expect(() => track('fee_shown', details)).not.toThrow();
  expect(calls).toEqual([
    [
      'checkout_progress',
      {
        channel: 'web',
        checkout_flow: 'storefront',
        source: 'web_checkout',
        checkout_step: 'fee_shown',
        shipping: 0,
        event_version: 1,
        currency: 'NGN',
      },
    ],
  ]);
});
