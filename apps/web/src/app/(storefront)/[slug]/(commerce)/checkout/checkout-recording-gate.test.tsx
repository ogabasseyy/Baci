import { render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { OGABASSEY_MERCHANT_ID } from '@/config/ogabassey';
import { isRecordableCheckoutDeclared } from '@/lib/posthog/checkout-recording-boundary';
import { CheckoutRecordingGate } from './checkout-recording-gate';

const mocks = vi.hoisted(() => ({
  bySlug: vi.fn(),
  byDomain: vi.fn(),
}));

vi.mock('@/lib/cached-data', () => ({
  getCachedMerchant: mocks.bySlug,
  getCachedMerchantByDomain: mocks.byDomain,
}));

async function renderGate(slug: string) {
  return render(
    await CheckoutRecordingGate({ params: Promise.resolve({ slug }) })
  );
}

afterEach(() => {
  vi.resetAllMocks();
  vi.unstubAllEnvs();
});

describe('CheckoutRecordingGate', () => {
  it.each([
    ['custom domain', 'ogabassey.com', 'byDomain'],
    ['platform path', 'ogabassey', 'bySlug'],
  ] as const)('declares the Ogabassey checkout reached by %s', async (_form, slug, lookup) => {
    mocks[lookup].mockResolvedValue({ id: OGABASSEY_MERCHANT_ID });

    const view = await renderGate(slug);

    expect(mocks[lookup]).toHaveBeenCalledWith(slug);
    expect(isRecordableCheckoutDeclared()).toBe(true);
    view.unmount();
    expect(isRecordableCheckoutDeclared()).toBe(false);
  });

  it.each([
    ['custom domain', 'other-store.com', 'byDomain'],
    ['platform path', 'other-store', 'bySlug'],
    // A slug alone is not identity.
    ['look-alike path', 'ogabassey', 'bySlug'],
  ] as const)('declares nothing for another store by %s', async (_form, slug, lookup) => {
    mocks[lookup].mockResolvedValue({
      id: '11111111-1111-4111-8111-111111111111',
      slug: 'ogabassey',
    });

    await renderGate(slug);

    expect(isRecordableCheckoutDeclared()).toBe(false);
  });

  it('declares nothing when recording is switched off', async () => {
    vi.stubEnv('NEXT_PUBLIC_CHECKOUT_REPLAY_ENABLED', 'false');
    mocks.byDomain.mockResolvedValue({ id: OGABASSEY_MERCHANT_ID });

    await renderGate('ogabassey.com');

    expect(isRecordableCheckoutDeclared()).toBe(false);
  });

  it('never breaks checkout when the store lookup fails', async () => {
    mocks.bySlug.mockRejectedValue(new Error('database unavailable'));

    await expect(renderGate('ogabassey')).resolves.toBeDefined();
    expect(isRecordableCheckoutDeclared()).toBe(false);
  });
});
