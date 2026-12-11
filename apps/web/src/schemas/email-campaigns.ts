import { z } from 'zod';

export const emailCampaignSegmentSchema = z.enum([
  'all_active',
  'recent_buyers_2026',
  'santa_wishers',
  'santa_granted_unpurchased',
  'santa_denied_bnpl',
]);

export const santaPresetIdSchema = z.enum([
  'santa-2026-vip-warmup',
  'santa-2026-new-customer-intro',
  'santa-2026-countdown',
  'santa-2026-launch',
  'santa-2026-final-hours',
  'santa-2026-new-year-2027',
]);

export type SantaPresetId = z.infer<typeof santaPresetIdSchema>;

export const createEmailCampaignSchema = z.union([
  z.object({
    presetId: santaPresetIdSchema,
    segment: emailCampaignSegmentSchema.optional(),
  }),
  z.object({
    name: z.string().trim().min(1).max(120),
    subject: z.string().trim().min(1).max(160),
    previewText: z.string().trim().max(200).optional(),
    htmlBody: z.string().trim().min(1).max(200_000).optional(),
    textBody: z.string().trim().min(1).max(100_000),
    segment: emailCampaignSegmentSchema.default('recent_buyers_2026'),
  }),
]);

export const sendEmailCampaignSchema = z.object({
  testEmail: z.email('Invalid test email address').max(254).optional(),
  batchLimit: z.coerce.number().int().min(1).max(500).optional(),
});

export const emailCampaignIdParamsSchema = z.object({
  id: z.uuid('Invalid campaign ID'),
});
