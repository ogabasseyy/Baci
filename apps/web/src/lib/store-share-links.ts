export interface StoreShareLinks {
  storeUrl: string;
  launchMessage: string;
  whatsappShareUrl: string;
  instagramBioText: string;
}

export function buildStoreShareLinks(
  slug: string | null | undefined,
  businessName: string | null | undefined
): StoreShareLinks | null {
  const cleanSlug = slug?.trim();
  if (!cleanSlug) return null;

  const rootDomain = (
    process.env.NEXT_PUBLIC_ROOT_DOMAIN || 'usebaci.com'
  ).trim();
  const displayName = businessName?.trim() || cleanSlug;
  const storeUrl = `https://${cleanSlug}.${rootDomain}`;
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
