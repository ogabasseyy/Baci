import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockGetStorefrontShellSnapshotBase = vi.fn();
const mockIsValidMerchantIdentifier = vi.fn<(value: string) => boolean>(
  () => true
);

vi.mock('./storefront-shell-snapshot', () => ({
  getStorefrontShellSnapshotBase: (...args: unknown[]) =>
    mockGetStorefrontShellSnapshotBase(...args),
}));
vi.mock('@/lib/validation', () => ({
  isValidMerchantIdentifier: (value: string) =>
    mockIsValidMerchantIdentifier(value),
}));

import { createStorefrontLayoutBaseResolver } from './storefront-layout-base-resolver';

describe('createStorefrontLayoutBaseResolver', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockIsValidMerchantIdentifier.mockReturnValue(true);
  });

  it('memoizes base snapshot resolution per request and skips lookup on invalid slugs', async () => {
    const baseSnapshot = {
      merchant: {
        id: 'merchant-1',
        user_id: '',
        business_name: 'Gadget Hub',
        business_type: 'electronics',
        slug: 'gadget-hub',
        template_id: 'ogabassey',
        is_published: true,
      },
      routingMode: 'path' as const,
      basePath: '/gadget-hub',
    };
    mockGetStorefrontShellSnapshotBase.mockResolvedValue(baseSnapshot);

    const resolveValid = createStorefrontLayoutBaseResolver(
      Promise.resolve({ slug: 'gadget-hub' })
    );
    const [first, second] = await Promise.all([resolveValid(), resolveValid()]);

    expect(first).toEqual({
      valid: true,
      slug: 'gadget-hub',
      shellSnapshotBase: baseSnapshot,
    });
    expect(second).toBe(first);
    expect(mockGetStorefrontShellSnapshotBase).toHaveBeenCalledTimes(1);

    mockIsValidMerchantIdentifier.mockReturnValue(false);
    const resolveInvalid = createStorefrontLayoutBaseResolver(
      Promise.resolve({ slug: 'bad/slug' })
    );
    expect(await resolveInvalid()).toEqual({
      valid: false,
      slug: 'bad/slug',
      shellSnapshotBase: null,
    });
  });
});
