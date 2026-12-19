import { z } from 'zod';
import { getNextDeploymentId } from '@/config/next-deployment-id';
import {
  OGABASSEY_DOMAIN,
  OGABASSEY_MERCHANT_ID,
  OGABASSEY_SLUG,
  OGABASSEY_URL,
} from '@/config/ogabassey';
import { STOREFRONT_PUBLIC_CACHE_POLICIES } from '@/config/storefront-cache';
import { getMerchantByIdentifier } from '@/lib/cached-data';
import { getPublishedCompareRouteIndex } from '@/lib/storefront-compare/get-cached-maintained-compare-route-manifest';

const headers = { 'Cache-Control': 'private, no-store' };
const categories = new Set<string>(
  STOREFRONT_PUBLIC_CACHE_POLICIES.find((p) => p.slug === OGABASSEY_SLUG)
    ?.cacheableCategorySegments
);

const categorySchema = z.string().refine((value) => categories.has(value));

// Only public slugs, no privileged client or caller-selected merchant.
// A miss is authoritative only inside a complete, revision-backed index.
export async function GET(request: Request) {
  const url = new URL(request.url);
  const input = categorySchema.safeParse(url.searchParams.get('category'));
  if (
    url.origin !== OGABASSEY_URL ||
    url.searchParams.size !== 1 ||
    !input.success
  ) {
    return new Response(null, { status: 404, headers });
  }
  const category = input.data;
  const unavailable = () => new Response(null, { status: 503, headers });
  try {
    const generatedAt = Date.now();
    const merchant = await getMerchantByIdentifier(OGABASSEY_DOMAIN);
    if (
      merchant?.id !== OGABASSEY_MERCHANT_ID ||
      merchant.is_published !== true
    )
      return unavailable();
    const index = await getPublishedCompareRouteIndex({
      merchantId: merchant.id,
      categorySlug: category,
      storeSlug: OGABASSEY_DOMAIN,
      storeUrl: OGABASSEY_URL,
    });
    if (!index?.complete || !index.revision) return unavailable();
    const routes = [...index.productRoutes];
    if (index.brandSlug) routes.push(index.brandSlug);
    if (!routes.length) return unavailable();
    // A deployment can change route selection without a catalogue mutation.
    const build = process.env.VERCEL_DEPLOYMENT_ID || getNextDeploymentId();
    return Response.json(
      {
        version: 1,
        category,
        revision: index.revision,
        routes,
        generatedAt,
        build,
      },
      { headers }
    );
  } catch {
    return unavailable();
  }
}
