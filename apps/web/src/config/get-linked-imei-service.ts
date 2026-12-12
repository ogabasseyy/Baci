import { IMEI_SERVICE_LINKS } from './imei-service-links';

export function getLinkedImeiService(hash: string) {
  const normalizedHash = hash.trim();
  if (!normalizedHash.startsWith('#')) return null;

  try {
    const [fragment] = normalizedHash.slice(1).split(/[?#]/, 1);
    const slug = decodeURIComponent(fragment ?? '')
      .trim()
      .toLowerCase();
    return Object.hasOwn(IMEI_SERVICE_LINKS, slug)
      ? IMEI_SERVICE_LINKS[slug as keyof typeof IMEI_SERVICE_LINKS]
      : null;
  } catch {
    // Malformed percent escapes are not service links.
    return null;
  }
}
