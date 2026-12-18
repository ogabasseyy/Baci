import { describe, expect, it, vi } from 'vitest';
import {
  hasCompletedMerchant,
  type MerchantLookupClient,
} from './has-completed-merchant';

describe('hasCompletedMerchant', () => {
  it('returns true when a merchant with business_name exists', async () => {
    const supabase: MerchantLookupClient = {
      from: vi.fn(() => ({
        select: vi.fn(() => ({
          eq: vi.fn(() => ({
            maybeSingle: vi.fn().mockResolvedValue({
              data: { business_name: 'Kicks Hub' },
            }),
          })),
        })),
      })),
    };

    await expect(hasCompletedMerchant(supabase, 'user-1')).resolves.toBe(true);
  });

  it('returns false when lookup rejects transiently', async () => {
    const supabase: MerchantLookupClient = {
      from: vi.fn(() => ({
        select: vi.fn(() => ({
          eq: vi.fn(() => ({
            maybeSingle: vi.fn().mockRejectedValue(new Error('network error')),
          })),
        })),
      })),
    };

    await expect(hasCompletedMerchant(supabase, 'user-1')).resolves.toBe(false);
  });
});
