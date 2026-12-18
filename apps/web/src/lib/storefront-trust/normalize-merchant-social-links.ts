import { normalizeAuthorityProfileUrl } from '@/lib/authority-profile-url';
import { isSocialPlatform, normalizeSocialUrl } from '@/lib/social';
import type { MerchantTrustProfileSource } from './merchant-trust-profile-types';

const AUTHORITY_PROFILE_KEYS = new Set([
  'github',
  'crunchbase',
  'wikidata',
  'wikipedia',
]);

export function normalizeMerchantSocialLinks(
  socialMedia: MerchantTrustProfileSource['social_media']
): Record<string, string> {
  if (!socialMedia) {
    return {};
  }

  const normalized: Record<string, string> = {};

  for (const [platform, value] of Object.entries(socialMedia)) {
    const cleaned = value?.trim();
    if (!cleaned) {
      continue;
    }

    if (isSocialPlatform(platform)) {
      const normalizedUrl = normalizeSocialUrl(cleaned, platform);
      if (normalizedUrl) {
        normalized[platform] = normalizedUrl;
      }
      continue;
    }

    if (AUTHORITY_PROFILE_KEYS.has(platform)) {
      const normalizedUrl = normalizeAuthorityProfileUrl(cleaned, platform);
      if (normalizedUrl) {
        normalized[platform] = normalizedUrl;
      }
      continue;
    }

    if (cleaned.startsWith('http://') || cleaned.startsWith('https://')) {
      normalized[platform] = cleaned;
    }
  }

  return normalized;
}
