import type { SupabaseClient } from '@supabase/supabase-js';
import { expect, it, vi } from 'vitest';
import { readCampaignBatch } from './campaign-batch';

it('bounds the batch and uses the database snapshot', async () => {
  const data = {
    total: 20,
    remaining: 10,
    recipients: [{ email: 'a@example.org', name: null }],
    deferred: false,
  };
  const rpc = vi.fn().mockResolvedValue({ data, error: null });
  const result = await readCampaignBatch(
    { rpc } as unknown as SupabaseClient,
    'campaign',
    900
  );
  expect(rpc).toHaveBeenCalledWith('email_worker_batch', {
    p_campaign: 'campaign',
    p_limit: 500,
  });
  expect(result.remaining).toBe(10);
});
it('fails closed on a malformed snapshot', async () => {
  const rpc = vi.fn().mockResolvedValue({ data: {}, error: null });
  await expect(
    readCampaignBatch({ rpc } as unknown as SupabaseClient, 'campaign', 100)
  ).rejects.toThrow();
});
