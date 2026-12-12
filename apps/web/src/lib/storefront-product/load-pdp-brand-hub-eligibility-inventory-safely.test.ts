import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ExpectedBrandAuthorityInventoryRejectionError } from '@/lib/storefront-category/brand-authority-inventory-rejection';
import { brandAuthorityTaxonomy } from '@/lib/storefront-category/brand-authority-taxonomy';
import { resolveEligibleCategoryHubDestinations } from '@/lib/storefront-content/eligible-hub-destinations';
import {
  loadPdpBrandHubEligibilityInventorySafely as load,
  pdpBrandHubReadCooldown,
} from './load-pdp-brand-hub-eligibility-inventory-safely';

type GetCachedBrandAuthorityInventoryModule =
  typeof import('@/lib/storefront-category/get-cached-brand-authority-inventory');

const read = vi.fn();
vi.mock(
  '@/lib/storefront-category/get-cached-brand-authority-inventory',
  async (importOriginal) => {
    const actual =
      (await importOriginal()) as GetCachedBrandAuthorityInventoryModule;
    return {
      ...actual,
      getCachedBrandAuthorityInventory: (...args: unknown[]) => read(...args),
      OPTIONAL_AUTHORITY_INVENTORY_MAX_PRODUCTS: 300,
    };
  }
);
const input = {
  merchantId: 'merchant-1',
  categorySlug: 'smartphones',
  productBrand: 'Apple',
};
const rows = Array.from({ length: 5 }, (_, i) => ({
  id: `p-${i}`,
  slug: `iphone-${i}`,
  name: `iPhone 15 ${i}`,
  brand: 'Apple',
  condition: 'new',
  price: 100,
  stock: 2,
  manage_stock: true,
}));
describe('PDP hub eligibility adapter', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    pdpBrandHubReadCooldown.reset();
    read.mockResolvedValue({ products: rows });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('requests the shared cached inventory without timeoutMs so PDP and article pages share one cache key', async () => {
    const products = await load(input);
    expect(read).toHaveBeenCalledWith(
      'merchant-1',
      'smartphones',
      expect.objectContaining({ brandKey: 'apple' }),
      { maxProducts: 300 }
    );
    expect(products[0]?.condition).toBe('new');
    const destinations = resolveEligibleCategoryHubDestinations({
      categorySlug: input.categorySlug,
      products,
      assumeCategoryScoped: true,
    });
    expect(destinations.brandHubs).toHaveLength(1);
    expect(destinations.familyHubs).toHaveLength(1);
  });

  it('races the PDP short deadline outside use cache, degrades quietly to [], and warms the shared cache when the read settles later', async () => {
    vi.useFakeTimers();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    let resolveSlow: (value: { products: typeof rows }) => void = () => {};
    read.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveSlow = resolve;
        })
    );

    const first = load({ ...input, timeoutMs: 1_000 });
    await vi.advanceTimersByTimeAsync(1_000);
    await expect(first).resolves.toEqual([]);
    expect(warn).not.toHaveBeenCalled();

    // Concurrent calls during the cooldown window return [] immediately without re-querying.
    await expect(load(input)).resolves.toEqual([]);
    expect(read).toHaveBeenCalledTimes(1);

    // Once the underlying `'use cache'` read finishes warming, cooldown clears for the next request.
    resolveSlow({ products: rows });
    await vi.advanceTimersByTimeAsync(1);
    read.mockResolvedValueOnce({ products: rows });
    await expect(load(input)).resolves.toHaveLength(5);
    expect(read).toHaveBeenCalledTimes(2);
    warn.mockRestore();
  });

  it('handles a late rejection after outer timeout without unhandled rejections and preserves the 30s cooldown', async () => {
    vi.useFakeTimers();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    let rejectSlow: (error: unknown) => void = () => {};
    read.mockImplementationOnce(
      () =>
        new Promise((_, reject) => {
          rejectSlow = reject;
        })
    );

    const first = load({ ...input, timeoutMs: 1_000 });
    await vi.advanceTimersByTimeAsync(1_000);
    await expect(first).resolves.toEqual([]);

    // Inner read later fails at 4.5s -> must not produce an unhandled rejection or clear cooldown.
    rejectSlow(
      new DOMException('The storefront read timed out', 'TimeoutError')
    );
    await Promise.resolve();
    await expect(load(input)).resolves.toEqual([]);
    expect(read).toHaveBeenCalledTimes(1);
    expect(warn).not.toHaveBeenCalled();

    // After the 30s cooldown expires, a fresh read runs again.
    await vi.advanceTimersByTimeAsync(30_000);
    read.mockResolvedValueOnce({ products: rows });
    await expect(load(input)).resolves.toHaveLength(5);
    expect(read).toHaveBeenCalledTimes(2);
    warn.mockRestore();
  });

  it('suppresses repeated console.warn storms and re-queries within a 30s cooldown window on unexpected errors', async () => {
    vi.useFakeTimers();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    read.mockRejectedValue(new Error('database unavailable'));

    for (let i = 0; i < 5; i++) {
      await expect(load(input)).resolves.toEqual([]);
    }

    expect(read).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledTimes(1);

    // After 30s, allows one more attempt and at most one more warning.
    await vi.advanceTimersByTimeAsync(30_000);
    await expect(load(input)).resolves.toEqual([]);
    expect(read).toHaveBeenCalledTimes(2);
    expect(warn).toHaveBeenCalledTimes(2);
    warn.mockRestore();
  });

  it('isolates cooldown scopes across merchantId, categorySlug, and brandKey', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    read.mockRejectedValueOnce(new Error('apple smartphones down'));

    await expect(load(input)).resolves.toEqual([]);
    // Same scope hits cooldown -> skipped
    await expect(load(input)).resolves.toEqual([]);
    expect(read).toHaveBeenCalledTimes(1);

    // Different brand in same merchant/category -> NOT cooled down
    read.mockResolvedValueOnce({
      products: rows.map((row) => ({ ...row, brand: 'Samsung' })),
    });
    await expect(
      load({ ...input, productBrand: 'Samsung' })
    ).resolves.toHaveLength(5);

    // Different category for same merchant/brand -> NOT cooled down
    read.mockResolvedValueOnce({ products: rows });
    await expect(
      load({ ...input, categorySlug: 'laptops' })
    ).resolves.toHaveLength(5);

    // Different merchant for same category/brand -> NOT cooled down
    read.mockResolvedValueOnce({ products: rows });
    await expect(
      load({ ...input, merchantId: 'merchant-2' })
    ).resolves.toHaveLength(5);

    expect(read).toHaveBeenCalledTimes(4);
    warn.mockRestore();
  });

  it.each([
    null,
    '',
    '  ',
    'unknown-brand',
  ])('does not read for unsupported brand %s', async (productBrand) => {
    expect(await load({ ...input, productBrand })).toEqual([]);
    expect(read).not.toHaveBeenCalled();
  });

  it('omits links on incomplete, inactive-category, timeout or database failures', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    for (const [index, message] of [
      'incomplete pool',
      'category unavailable',
      'timeout',
      'database unavailable',
    ].entries()) {
      read.mockRejectedValueOnce(new Error(message));
      expect(await load({ ...input, merchantId: `merchant-${index}` })).toEqual(
        []
      );
    }
    warn.mockRestore();
  });

  it('suppresses console.warn on expected fail-closed verdicts', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    read.mockRejectedValueOnce(
      new ExpectedBrandAuthorityInventoryRejectionError(
        'Brand authority category unavailable'
      )
    );
    expect(await load(input)).toEqual([]);
    read.mockRejectedValueOnce(
      new ExpectedBrandAuthorityInventoryRejectionError(
        'Brand authority inventory exceeds complete-pool budget'
      )
    );
    expect(await load(input)).toEqual([]);
    expect(warn).not.toHaveBeenCalled();
    warn.mockRestore();
  });

  it('uses the destination threshold for available products', async () => {
    read.mockResolvedValueOnce({
      products: rows,
    });
    expect(await load(input)).toHaveLength(5);
    read.mockResolvedValueOnce({
      products: rows.slice(0, 4),
    });
    expect(await load(input)).toEqual([]);
    read.mockResolvedValueOnce({
      products: [
        ...rows.slice(0, 4),
        { ...rows[0], id: 'p-other', brand: 'Samsung' },
      ],
    });
    expect(await load(input)).toEqual([]);
  });

  it('keeps specification metadata for hub candidates', async () => {
    read.mockResolvedValueOnce({
      products: rows.map((row) => ({
        ...row,
        product_key_specs: { chipset: 'A18' },
      })),
    });
    expect((await load(input))[0].product_key_specs).toMatchObject({
      battery_mah: null,
      has_ois: null,
      chipset: 'A18',
    });
  });

  it('fails closed when taxonomy resolution throws', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const spy = vi
      .spyOn(brandAuthorityTaxonomy, 'getEntries')
      .mockImplementation(() => {
        throw new Error('taxonomy unavailable');
      });
    expect(await load(input)).toEqual([]);
    spy.mockRestore();
    warn.mockRestore();
  });
});
