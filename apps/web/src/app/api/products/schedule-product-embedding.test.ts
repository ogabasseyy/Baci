import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it, vi } from 'vitest';
import { scheduleProductEmbedding } from './schedule-product-embedding';

describe('scheduleProductEmbedding', () => {
  it('invokes generate-embedding with the formatted product payload', async () => {
    const invoke = vi.fn().mockResolvedValue({ data: null, error: null });
    const supabase = { functions: { invoke } } as unknown as SupabaseClient;

    scheduleProductEmbedding({
      brand: 'Apple',
      category: 'Phones',
      description: 'Flagship phone',
      name: 'iPhone 16',
      productId: 'prod-1',
      supabase,
    });

    expect(invoke).toHaveBeenCalledWith(
      'generate-embedding',
      expect.objectContaining({
        body: expect.objectContaining({
          id: 'prod-1',
          type: 'product',
        }),
      })
    );
  });
});
