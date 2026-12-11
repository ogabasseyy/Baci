import type { CachedMerchant } from '@/lib/cached-data';

function readSocialString(
  record: Record<string, unknown>,
  key: string
): string {
  const value = record[key];
  return typeof value === 'string' ? value : '';
}

export function buildSocialMediaDraftFromRecord(
  socialMedia: unknown
): Record<string, string> {
  const record =
    socialMedia &&
    typeof socialMedia === 'object' &&
    !Array.isArray(socialMedia)
      ? (socialMedia as Record<string, unknown>)
      : {};

  return {
    twitter: readSocialString(record, 'twitter'),
    facebook: readSocialString(record, 'facebook'),
    instagram: readSocialString(record, 'instagram'),
    tiktok: readSocialString(record, 'tiktok'),
    youtube: readSocialString(record, 'youtube'),
    pinterest: readSocialString(record, 'pinterest'),
    linkedin: readSocialString(record, 'linkedin'),
    snapchat: readSocialString(record, 'snapchat'),
  };
}

export function buildSocialMediaDraft(
  merchant: CachedMerchant | null | undefined
): Record<string, string> {
  return buildSocialMediaDraftFromRecord(merchant?.social_media);
}

export function buildNextSocialMediaSyncState({
  previousVersion,
  savedSocialMedia,
  savedTwitter,
  socialUnchangedDuringSave,
  twitterUnchangedDuringSave = true,
}: {
  previousVersion: number;
  savedSocialMedia?: Record<string, string>;
  savedTwitter?: string;
  socialUnchangedDuringSave: boolean;
  twitterUnchangedDuringSave?: boolean;
}): {
  mode: 'replace' | 'twitter-only';
  values: Record<string, string>;
  version: number;
} | null {
  const hasFullSocialSnapshot = savedSocialMedia !== undefined;
  if (!hasFullSocialSnapshot && savedTwitter === undefined) {
    return null;
  }
  if (hasFullSocialSnapshot && socialUnchangedDuringSave) {
    return {
      mode: 'replace',
      values: {
        ...savedSocialMedia,
        ...(savedTwitter !== undefined ? { twitter: savedTwitter } : {}),
      },
      version: previousVersion + 1,
    };
  }
  if (!twitterUnchangedDuringSave) {
    return null;
  }
  return {
    mode: 'twitter-only',
    values: {
      ...(savedSocialMedia ?? {}),
      ...(savedTwitter !== undefined ? { twitter: savedTwitter } : {}),
    },
    version: previousVersion + 1,
  };
}
