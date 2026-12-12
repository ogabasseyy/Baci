import type { SupabaseClient } from '@supabase/supabase-js';
import { expect, it, vi } from 'vitest';
import { isSkipped } from './is-skipped';

it('distinguishes terminal suppression from a deferred claim', async () => {
  const q = {
    select: () => q,
    eq: () => q,
    maybeSingle: vi
      .fn()
      .mockResolvedValueOnce({ data: { status: 'suppressed' } })
      .mockResolvedValueOnce({ data: { status: 'pending' } }),
  };
  const db = { from: () => q } as unknown as SupabaseClient;
  expect(await isSkipped(db, 'one', 'a@example.com')).toBe(true);
  expect(await isSkipped(db, 'one', 'b@example.com')).toBe(false);
});
