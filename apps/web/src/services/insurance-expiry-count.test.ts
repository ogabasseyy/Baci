import type { SupabaseClient } from '@supabase/supabase-js';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { countExpiringAssurancePolicies } from './insurance-expiry-count';

const mockWarn = vi.fn();

vi.mock('@/lib/logger', () => ({
  logger: {
    warn: (...args: unknown[]) => mockWarn(...args),
  },
}));

describe('countExpiringAssurancePolicies', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('returns the count of active policies expiring in the window', async () => {
    const lte = vi.fn().mockResolvedValue({ count: 4, error: null });
    const gte = vi.fn().mockReturnValue({ lte });
    const eqStatus = vi.fn().mockReturnValue({ gte });
    const eqMerchant = vi.fn().mockReturnValue({ eq: eqStatus });
    const select = vi.fn().mockReturnValue({ eq: eqMerchant });
    const supabase = {
      from: vi.fn().mockReturnValue({ select }),
    } as unknown as SupabaseClient;

    await expect(
      countExpiringAssurancePolicies(supabase, 'merch-1', 30)
    ).resolves.toBe(4);
    expect(mockWarn).not.toHaveBeenCalled();
  });

  it('returns 0 and warns when the query returns an error', async () => {
    const lte = vi
      .fn()
      .mockResolvedValue({ count: null, error: { message: 'rls failure' } });
    const gte = vi.fn().mockReturnValue({ lte });
    const eqStatus = vi.fn().mockReturnValue({ gte });
    const eqMerchant = vi.fn().mockReturnValue({ eq: eqStatus });
    const select = vi.fn().mockReturnValue({ eq: eqMerchant });
    const supabase = {
      from: vi.fn().mockReturnValue({ select }),
    } as unknown as SupabaseClient;

    await expect(
      countExpiringAssurancePolicies(supabase, 'merch-1')
    ).resolves.toBe(0);
    expect(mockWarn).toHaveBeenCalledTimes(1);
  });

  it('returns 0 and warns when the query throws', async () => {
    const supabase = {
      from: vi.fn(() => {
        throw new Error('mock table not stubbed');
      }),
    } as unknown as SupabaseClient;

    await expect(
      countExpiringAssurancePolicies(supabase, 'merch-1')
    ).resolves.toBe(0);
    expect(mockWarn).toHaveBeenCalledTimes(1);
  });
});
