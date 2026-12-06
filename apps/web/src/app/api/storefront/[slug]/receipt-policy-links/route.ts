import type { NextRequest } from 'next/server';
import {
  applyRateLimit,
  createRateLimitResponse,
  getRateLimitBucketKey,
} from '@/lib/rate-limit';
import { loadPublicDocumentPolicyLinks } from '@/lib/storefront-trust/receipt-policy-links';
import { storefrontAccountDocumentQuerySchema } from '@/schemas/storefront-account-document';

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ slug: string }> }
) {
  const slug = storefrontAccountDocumentQuerySchema.safeParse({
    merchantSlug: (await params).slug,
  });
  if (!slug.success) {
    return Response.json({ error: 'Invalid store' }, { status: 400 });
  }

  const rate = await applyRateLimit(
    getRateLimitBucketKey(request),
    '/api/storefront/:slug/receipt-policy-links',
    { maxRequests: 60, windowMs: 60_000 }
  );
  if (!rate.allowed) {
    return createRateLimitResponse(rate.limit, rate.remaining, rate.resetTime);
  }

  // Unknown stores, disabled links and optional lookup failures all yield
  // an empty payload so previews can use the same fallback for each case.
  const links = await loadPublicDocumentPolicyLinks(slug.data.merchantSlug);
  return Response.json(links, { headers: { 'Cache-Control': 'no-store' } });
}
