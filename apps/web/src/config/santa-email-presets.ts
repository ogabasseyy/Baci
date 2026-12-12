import type { EmailCampaignSegment } from '@/lib/aws-ses/segment-recipients';
import type { SantaPresetId } from '@/schemas/email-campaigns';

const santaPresets: Record<
  SantaPresetId,
  { label: string; segment: EmailCampaignSegment }
> = {
  'santa-2026-vip-warmup': {
    label: '1A. Personal invitation for 2026 paid buyers (choose A or B)',
    segment: 'recent_buyers_2026',
  },
  'santa-2026-new-customer-intro': {
    label: '1B. Santa introduction for 2026 paid buyers (choose A or B)',
    segment: 'recent_buyers_2026',
  },
  'santa-2026-countdown': {
    label: '2. Countdown (Dec 16–18)',
    segment: 'all_active',
  },
  'santa-2026-launch': {
    label: '3. Launch Day (Dec 22)',
    segment: 'all_active',
  },
  'santa-2026-final-hours': {
    label: '4. Final 48h (Dec 29–30)',
    segment: 'santa_wishers',
  },
  'santa-2026-new-year-2027': {
    label: '5. New Year 2027 (Jan 1)',
    segment: 'all_active',
  },
};

export const SANTA_PRESETS_SUMMARY = Object.entries(santaPresets).map(
  ([id, preset]) => ({ id, ...preset })
);

export function getSantaPresetSegment(id: SantaPresetId): EmailCampaignSegment {
  return santaPresets[id].segment;
}
