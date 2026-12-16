import {
  Award,
  MapPin,
  RefreshCw,
  ShieldCheck,
  Star,
} from 'lucide-react';
import type React from 'react';
import type { MerchantReviewAuthority } from '@/lib/storefront-trust/merchant-trust-profile-types';

export interface AboutStatItem {
  label: string;
  value: string;
  href?: string;
  icon: React.ComponentType<{
    size?: number;
    'aria-hidden'?: React.AriaAttributes['aria-hidden'];
  }>;
}

function normalizeSafeHttpsUrl(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  if (!trimmed) return undefined;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' ? parsed.toString() : undefined;
  } catch {
    return undefined;
  }
}

export function buildAboutStats({
  isOgabassey,
  returnWindowDays,
  reviewAuthority,
}: {
  isOgabassey: boolean;
  returnWindowDays?: number;
  reviewAuthority?: MerchantReviewAuthority;
}): AboutStatItem[] {
  const hasVerifiedGoogleRating =
    typeof reviewAuthority?.rating === 'number' &&
    Number.isFinite(reviewAuthority.rating) &&
    reviewAuthority.rating >= 1 &&
    reviewAuthority.rating <= 5 &&
    typeof reviewAuthority.totalReviews === 'number' &&
    reviewAuthority.totalReviews > 0;

  const firstStat: AboutStatItem = hasVerifiedGoogleRating
    ? {
        label: `${reviewAuthority.attributionLabel || 'Google Maps'} (${reviewAuthority.totalReviews} reviews)`,
        value: `${(Math.round((reviewAuthority.rating as number) * 10) / 10).toFixed(1)} / 5`,
        href: normalizeSafeHttpsUrl(reviewAuthority.googleMapsUrl),
        icon: Star,
      }
    : {
        label: 'Pre-Purchase Safety',
        value: 'IMEI Check',
        icon: ShieldCheck,
      };

  const normalizedReturnWindowDays =
    typeof returnWindowDays === 'number' &&
    Number.isFinite(returnWindowDays) &&
    returnWindowDays > 0
      ? Math.round(returnWindowDays)
      : isOgabassey
        ? 14
        : undefined;

  const stats: AboutStatItem[] = [firstStat];
  if (normalizedReturnWindowDays !== undefined) {
    stats.push({
      label: isOgabassey
        ? 'In-Store Defect Returns'
        : 'Published Return Window',
      value: `${normalizedReturnWindowDays} Days`,
      icon: ShieldCheck,
    });
  }

  stats.push(
    isOgabassey
      ? {
          label: 'Serving Lagos & Nigeria',
          value: 'Since 2020',
          icon: MapPin,
        }
      : {
          label: 'Quality-Checked Devices',
          value: 'Verified',
          icon: Award,
        },
    isOgabassey
      ? {
          label: 'Buy, Swap & Repair Service',
          value: '3-in-1',
          icon: RefreshCw,
        }
      : {
          label: 'Direct Storefront',
          value: 'Online Support',
          icon: RefreshCw,
        }
  );

  return stats;
}
