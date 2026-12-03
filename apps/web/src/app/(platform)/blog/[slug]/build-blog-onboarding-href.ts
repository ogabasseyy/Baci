import { BUSINESS_TYPES } from '@/config/business-types';
import type { PlatformBlogPost } from '@/lib/platform-blog';
import { sanitizeOnboardingStoreName } from '@/lib/sanitize-onboarding-store-name';

export type BlogOnboardingPostInput = Pick<
  PlatformBlogPost,
  'category' | 'keywords' | 'slug' | 'tags' | 'title'
>;

const CATEGORY_HINTS: ReadonlyArray<{
  businessTypeId: string;
  pattern: RegExp;
}> = [
  {
    businessTypeId: 'fashion',
    pattern: /\b(fashion|apparel|clothing|thrift|sneaker|boutique)\b/i,
  },
  {
    businessTypeId: 'electronics',
    pattern: /\b(phone|phones|gadget|gadgets|laptop|electronics|tech)\b/i,
  },
  {
    businessTypeId: 'hair-extensions',
    pattern: /\b(hair|wig|wigs|extensions|bundles)\b/i,
  },
  {
    businessTypeId: 'health-beauty',
    pattern: /\b(beauty|skincare|cosmetics|makeup|fragrance|wellness)\b/i,
  },
  {
    businessTypeId: 'handmade',
    pattern: /\b(handmade|crafts?|artisan|beadwork|crochet|pottery)\b/i,
  },
  {
    businessTypeId: 'food-beverage',
    pattern: /\b(food|grocery|groceries|restaurant|bakery|snacks|drinks)\b/i,
  },
  {
    businessTypeId: 'home-goods',
    pattern:
      /\b(home\s+goods|home\s+decor|furniture|decor|kitchenware|interior)\b/i,
  },
  {
    businessTypeId: 'pharmaceuticals',
    pattern: /\b(pharmacy|pharmaceuticals|supplement|medicine)\b/i,
  },
];

export function inferOnboardingCategoryFromPost(
  post: BlogOnboardingPostInput
): string | null {
  const validIds = new Set(
    Object.values(BUSINESS_TYPES).map((item) => item.id)
  );
  const haystack = [
    post.category ?? '',
    post.title,
    post.slug.replace(/-/g, ' '),
    ...(post.tags ?? []),
    ...(post.keywords ?? []),
  ].join(' ');

  for (const hint of CATEGORY_HINTS) {
    if (validIds.has(hint.businessTypeId) && hint.pattern.test(haystack)) {
      return hint.businessTypeId;
    }
  }
  return null;
}

export function buildBlogOnboardingHref(
  post: BlogOnboardingPostInput,
  storeName?: string
): string {
  const params = new URLSearchParams({
    source: 'blog',
    article: post.slug,
  });
  const category = inferOnboardingCategoryFromPost(post);
  if (category) {
    params.set('category', category);
  }
  const sanitizedName = sanitizeOnboardingStoreName(storeName);
  if (sanitizedName) {
    params.set('name', sanitizedName);
  }
  return `/onboarding?${params.toString()}`;
}
