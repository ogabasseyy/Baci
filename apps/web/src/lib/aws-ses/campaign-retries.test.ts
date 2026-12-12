import type { SupabaseClient } from '@supabase/supabase-js';
import { expect, it, vi } from 'vitest';
import { readCampaignBatch } from './campaign-batch';
import { markCampaignDeliverySendStarted } from './campaign-delivery-store';

it('propagates a late reputation pause for queue handling', async () => {
  const rpc = vi
    .fn()
    .mockResolvedValue({ error: { message: 'Sending paused' } });
  await expect(
    readCampaignBatch({ rpc } as unknown as SupabaseClient, 'campaign')
  ).rejects.toThrow(/paused/);
});
it('retries only an explicit short pacing rollback with the same claim', async () => {
  const rpc = vi
    .fn()
    .mockResolvedValueOnce({ error: { code: 'PES01', details: '1' } })
    .mockResolvedValueOnce({ data: 'started' });
  expect(
    await markCampaignDeliverySendStarted(
      { rpc } as unknown as SupabaseClient,
      {
        campaignId: 'campaign',
        merchantId: 'merchant',
        recipientEmail: 'a@example.com',
        claimToken: 'token',
      }
    )
  ).toBe('started');
  expect(rpc.mock.calls[0]).toEqual(rpc.mock.calls[1]);
});
