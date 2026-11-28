import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ row: vi.fn(), eq: vi.fn() }));
vi.mock('server-only', () => ({}));
vi.mock('@/lib/supabase/public', () => ({
  createPublicClient: () => ({
    from: () => {
      const chain: Record<string, unknown> = {};
      chain.select = () => chain;
      chain.eq = (...args: unknown[]) => {
        mocks.eq(...args);
        return chain;
      };
      chain.maybeSingle = () => mocks.row();
      return chain;
    },
  }),
}));

import { findProductIdBySlug } from './find-product-id-by-slug';

const input = { merchantId: 'm-1', slug: 'demo-phone-x' };

beforeEach(() => {
  vi.clearAllMocks();
  mocks.row.mockResolvedValue({ data: { id: 'p-1' }, error: null });
});

describe('findProductIdBySlug', () => {
  it('finds the store’s active product that has the slug today', async () => {
    expect(await findProductIdBySlug(input)).toBe('p-1');
    expect(mocks.eq.mock.calls).toEqual([
      ['merchant_id', 'm-1'],
      ['slug', 'demo-phone-x'],
      ['status', 'active'],
    ]);
  });

  it('returns null when no product has it', async () => {
    mocks.row.mockResolvedValue({ data: null, error: null });

    expect(await findProductIdBySlug(input)).toBeNull();
  });

  it('throws when the catalog cannot be read', async () => {
    mocks.row.mockResolvedValue({ data: null, error: { message: 'down' } });

    await expect(findProductIdBySlug(input)).rejects.toThrow();
  });
});
