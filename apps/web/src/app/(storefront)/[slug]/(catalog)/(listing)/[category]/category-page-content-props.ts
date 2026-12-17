export interface PageProps {
  params: Promise<{ slug: string; category: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
  titleHeading?: 'h1' | 'h2';
  canonicalBaseUrl?: string;
  seoPageName?: string;
  trustedGraphics?: boolean;
  hubSlug?: string;
  /** Only true on the dynamic `[category]/page.tsx` route; false on curated hubs. */
  emitStaticQuerySeoTags?: boolean;
}
