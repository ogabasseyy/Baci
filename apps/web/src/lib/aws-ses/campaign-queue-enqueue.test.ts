import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it } from 'vitest';
import { queueEmailCampaignForWorker } from './campaign-queue-enqueue';

describe('queueEmailCampaignForWorker', () => {
  it('rejects queueing when AWS_SES_UNSUBSCRIBE_SECRET is missing', async () => {
    await expect(
      queueEmailCampaignForWorker({
        campaignId: 'camp-1',
        merchantId: 'merchant-1',
        supabase: {} as SupabaseClient,
        config: { region: 'eu-west-1', configured: true },
      })
    ).rejects.toThrow(/AWS_SES_UNSUBSCRIBE_SECRET/);
  });
});
