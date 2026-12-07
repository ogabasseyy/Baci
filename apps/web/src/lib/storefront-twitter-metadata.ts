import type { Metadata } from 'next';
import { getBrandMatchedTwitterHandle } from './brand-matched-twitter-handle';
import { getStorefrontTwitterImages } from './storefront-social-images';

export interface StorefrontTwitterMetadataInput {
  baseUrl: string;
  businessName?: string | null;
  description: string;
  images?: Array<string | null | undefined>;
  socialMedia?: Record<string, string | null | undefined> | null;
  title: string;
}

/**
 * Builds merchant-scoped Twitter Card metadata that replaces the platform root
 * layout's `@usebaci` creator/title/image fallback on storefront routes.
 */
export function buildStorefrontTwitterMetadata({
  baseUrl,
  businessName,
  description,
  images,
  socialMedia,
  title,
}: StorefrontTwitterMetadataInput): NonNullable<Metadata['twitter']> {
  const twitterHandle = businessName
    ? getBrandMatchedTwitterHandle(businessName, socialMedia?.twitter)
    : undefined;
  const resolvedImages = getStorefrontTwitterImages(baseUrl, ...(images ?? []));

  return {
    card: 'summary_large_image',
    title,
    description,
    ...(resolvedImages.length > 0 ? { images: resolvedImages } : {}),
    ...(twitterHandle
      ? {
          site: twitterHandle,
          creator: twitterHandle,
        }
      : {}),
  };
}
