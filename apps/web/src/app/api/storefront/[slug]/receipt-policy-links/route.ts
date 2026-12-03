import type { NextRequest } from 'next/server';
import {
  applyRateLimit,
  createRateLimitResponse,
  getRateLimitBucketKey,
} from '@/lib/rate-limit';
import { loadPublicReceiptPolicyLinks } from '@/lib/storefront-trust/receipt-policy-links';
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

  try {
    const links = await loadPublicReceiptPolicyLinks(slug.data.merchantSlug);
    return Response.json(links ?? {});
  } catch {
    return Response.json(
      { error: 'Receipt policy links are temporarily unavailable' },
      { status: 503 }
    );
  }
}
