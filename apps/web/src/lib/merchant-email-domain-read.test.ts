import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it, vi } from 'vitest';
import { getMerchantEmailDomain } from './merchant-email-domain-read';

describe('getMerchantEmailDomain', () => {
  it('reads only the requested merchant through the supplied client', async () => {
    const eq = vi.fn().mockReturnValue({
      maybeSingle: async () => ({
        data: {
          domain: 'shop.example.com',
          sender_local_part: 'orders',
          status: 'verified',
          enabled: true,
        },
        error: null,
      }),
    });
    const supabase = {
      from: () => ({ select: () => ({ eq }) }),
    } as unknown as SupabaseClient;
    expect(await getMerchantEmailDomain('merchant-1', supabase)).toEqual({
      domain: 'shop.example.com',
      senderLocalPart: 'orders',
      status: 'verified',
      enabled: true,
      records: [],
    });
    expect(eq).toHaveBeenCalledWith('merchant_id', 'merchant-1');
  });
});
