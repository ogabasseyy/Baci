import { describe, expect, it, vi } from 'vitest';
import type { createClient } from '@/lib/supabase/client';
import { hasCompletedMerchant } from './has-completed-merchant';

type SupabaseClient = ReturnType<typeof createClient>;

describe('hasCompletedMerchant', () => {
  it('returns true when a merchant with business_name exists', async () => {
    const supabase = {
      from: vi.fn(() => ({
        select: vi.fn(() => ({
          eq: vi.fn(() => ({
            maybeSingle: vi.fn().mockResolvedValue({
              data: { business_name: 'Kicks Hub' },
            }),
          })),
        })),
      })),
    } as unknown as SupabaseClient;

    await expect(hasCompletedMerchant(supabase, 'user-1')).resolves.toBe(true);
  });

  it('returns false when lookup rejects transiently', async () => {
    const supabase = {
      from: vi.fn(() => ({
        select: vi.fn(() => ({
          eq: vi.fn(() => ({
            maybeSingle: vi.fn().mockRejectedValue(new Error('network error')),
          })),
        })),
      })),
    } as unknown as SupabaseClient;

    await expect(hasCompletedMerchant(supabase, 'user-1')).resolves.toBe(false);
  });
});
