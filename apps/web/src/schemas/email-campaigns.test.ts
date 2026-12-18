import { describe, expect, it } from 'vitest';
import {
  createEmailCampaignSchema,
  emailCampaignIdParamsSchema,
  emailCampaignSegmentSchema,
  santaPresetIdSchema,
  sendEmailCampaignSchema,
} from './email-campaigns';

describe('email-campaigns schemas', () => {
  it('validates Santa presets including new-customer-intro, segments, and send payloads', () => {
    expect(santaPresetIdSchema.safeParse('santa-2026-vip-warmup').success).toBe(
      true
    );
    expect(
      santaPresetIdSchema.safeParse('santa-2026-new-customer-intro').success
    ).toBe(true);
    expect(emailCampaignSegmentSchema.safeParse('all_active').success).toBe(
      true
    );
    expect(
      createEmailCampaignSchema.safeParse({
        presetId: 'santa-2026-new-customer-intro',
      }).success
    ).toBe(true);
    expect(
      sendEmailCampaignSchema.safeParse({ testEmail: 'j.bassey@ogabassey.com' })
        .success
    ).toBe(true);
    expect(
      emailCampaignIdParamsSchema.safeParse({
        id: '11111111-1111-4111-8111-111111111111',
      }).success
    ).toBe(true);
  });
});
