import { buildStoreUrl } from '@/lib/store-url';

export interface StoreShareLinks {
  storeUrl: string;
  launchMessage: string;
  whatsappShareUrl: string;
  instagramBioText: string;
}

export function buildStoreShareLinks(
  slug: string | null | undefined,
  businessName: string | null | undefined,
  customDomain?: string | null
): StoreShareLinks | null {
  const cleanSlug = slug?.trim();
  if (!cleanSlug) return null;

  const displayName = businessName?.trim() || cleanSlug;
  const storeUrl = buildStoreUrl({
    slug: cleanSlug,
    custom_domain: customDomain ?? undefined,
  });
  const launchMessage = `We're live! Shop ${displayName} online and order directly here: ${storeUrl}`;
  const whatsappShareUrl = `https://wa.me/?text=${encodeURIComponent(launchMessage)}`;
  const instagramBioText = `Shop ${displayName} online: ${storeUrl}`;

  return {
    storeUrl,
    launchMessage,
    whatsappShareUrl,
    instagramBioText,
  };
}
