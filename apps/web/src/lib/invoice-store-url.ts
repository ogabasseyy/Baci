import { getCustomDomainForSlug } from '@/lib/domain-cache-simple';
import { buildStoreUrl } from '@/lib/store-url';

export async function resolveInvoiceStoreUrl(slug: string): Promise<string> {
  return buildStoreUrl({
    slug,
    custom_domain: (await getCustomDomainForSlug(slug)) ?? undefined,
  });
}
