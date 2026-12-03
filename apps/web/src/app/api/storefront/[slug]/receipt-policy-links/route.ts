import { loadPublicReceiptPolicyLinks } from '@/lib/storefront-trust/receipt-policy-links';
import { storefrontAccountDocumentQuerySchema } from '@/schemas/storefront-account-document';

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ slug: string }> }
) {
  const slug = storefrontAccountDocumentQuerySchema.safeParse({
    merchantSlug: (await params).slug,
  });
  if (!slug.success) {
    return Response.json({ error: 'Invalid store' }, { status: 400 });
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
