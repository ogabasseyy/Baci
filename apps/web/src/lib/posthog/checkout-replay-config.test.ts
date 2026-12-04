import { describe, expect, it } from 'vitest';
import { buildCheckoutReplayConfig } from '@/lib/posthog/checkout-replay-config';

describe('buildCheckoutReplayConfig', () => {
  it('replaces recorded text with the supplied mask', () => {
    const config = buildCheckoutReplayConfig('[Filtered]');

    expect(config.maskTextSelector).toBe('body');
    expect(config.maskTextFn?.('Ada Lovelace')).toBe('[Filtered]');
    expect(config.maskAllInputs).toBe(true);
  });

  it('drops the query and fragment from a recorded address', () => {
    const mask = buildCheckoutReplayConfig('x').maskCapturedNetworkRequestFn;
    const request = {
      name: 'https://shop.test/checkout?email=a%40b.test#step',
      entryType: 'resource',
    } as Parameters<NonNullable<typeof mask>>[0];

    expect(mask?.(request)).toMatchObject({
      name: 'https://shop.test/checkout',
      entryType: 'resource',
    });
  });
});
