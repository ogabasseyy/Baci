const GENERIC_BUSINESS_NAME_TOKENS = new Set([
  'co',
  'company',
  'corp',
  'corporation',
  'enterprise',
  'enterprises',
  'inc',
  'incorporated',
  'limited',
  'llc',
  'ltd',
  'ng',
  'nigeria',
  'official',
  'plc',
  'service',
  'services',
  'shop',
  'store',
  'group',
  'holdings',
  'technologies',
  'technology',
]);

function compactIdentity(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, '');
}

function merchantIdentityCandidates(businessName: string): string[] {
  const words = businessName
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
  const fullIdentity = compactIdentity(businessName);
  const coreIdentity = words
    .filter((word) => !GENERIC_BUSINESS_NAME_TOKENS.has(word))
    .join('');
  return [
    ...new Set(
      [fullIdentity, coreIdentity].filter((value) => value.length > 0)
    ),
  ];
}

const LINKEDIN_PROFILE_PATH_PREFIXES = new Set([
  'company',
  'in',
  'school',
  'showcase',
]);

const WIKIDATA_HOSTS = new Set(['wikidata.org', 'www.wikidata.org']);
const WIKIDATA_ENTITY_ID_REGEX = /^Q[1-9]\d*$/;
const WIKIPEDIA_HOST_REGEX = /^[a-z]{2,3}(?:-[a-z]{2,8})?\.wikipedia\.org$/;

function isCanonicalWikidataEntityUrl(url: URL): boolean {
  if (
    url.protocol !== 'https:' ||
    !WIKIDATA_HOSTS.has(url.hostname.toLowerCase())
  ) {
    return false;
  }
  const pathSegments = url.pathname.split('/').filter(Boolean);
  return (
    pathSegments.length === 2 &&
    (pathSegments[0] === 'wiki' || pathSegments[0] === 'entity') &&
    WIKIDATA_ENTITY_ID_REGEX.test(pathSegments[1] ?? '')
  );
}

function profileIdentityCandidates(
  urlValue: string
): string[] | 'opaque-authority' {
  try {
    const url = new URL(urlValue);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') {
      return [];
    }
    if (isCanonicalWikidataEntityUrl(url)) {
      return 'opaque-authority';
    }
    const pathSegments = url.pathname.split('/').filter(Boolean);
    const hostname = url.hostname.toLowerCase();
    const isLinkedIn =
      hostname === 'linkedin.com' || hostname.endsWith('.linkedin.com');
    const isCrunchbase =
      hostname === 'crunchbase.com' || hostname === 'www.crunchbase.com';
    const isWikipedia = WIKIPEDIA_HOST_REGEX.test(hostname);

    let profileSegment = pathSegments[0];
    if (
      isLinkedIn &&
      pathSegments[0] &&
      LINKEDIN_PROFILE_PATH_PREFIXES.has(pathSegments[0].toLowerCase())
    ) {
      profileSegment = pathSegments[1];
    } else if (
      isCrunchbase &&
      pathSegments[0]?.toLowerCase() === 'organization'
    ) {
      profileSegment = pathSegments[1];
    } else if (isWikipedia && url.pathname.startsWith('/wiki/')) {
      profileSegment = url.pathname.slice('/wiki/'.length).replace(/\/+$/, '');
    }

    if (!profileSegment) {
      return [];
    }

    const decoded = decodeURIComponent(profileSegment);
    const compact = compactIdentity(decoded);
    const core = decoded
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter(
        (word) => word.length > 0 && !GENERIC_BUSINESS_NAME_TOKENS.has(word)
      )
      .join('');
    return [...new Set([compact, core].filter((value) => value.length > 0))];
  } catch {
    return [];
  }
}

const PROFILE_IDENTITY_AFFIXES = ['ng', 'nigeria', 'official'] as const;
const PROFILE_IDENTITY_PREFIXES = ['use'] as const;

function profileMatchesBrandIdentity(
  profile: string,
  brandIdentity: string
): boolean {
  if (profile === brandIdentity) {
    return true;
  }

  if (brandIdentity.length >= 5 && profile.startsWith(brandIdentity)) {
    const suffix = profile.slice(brandIdentity.length);
    const finalBrandCharacter = brandIdentity.at(-1);
    if (
      suffix.length <= 2 &&
      finalBrandCharacter &&
      [...suffix].every((character) => character === finalBrandCharacter)
    ) {
      return true;
    }
  }

  return (
    PROFILE_IDENTITY_AFFIXES.some(
      (affix) =>
        profile === `${brandIdentity}${affix}` ||
        profile === `${affix}${brandIdentity}`
    ) ||
    PROFILE_IDENTITY_PREFIXES.some(
      (prefix) => profile === `${prefix}${brandIdentity}`
    )
  );
}

export function filterBrandMatchedSocialProfiles(
  businessName: string,
  urls: Iterable<string>
): string[] {
  const brandIdentities = merchantIdentityCandidates(businessName);
  if (brandIdentities.length === 0) {
    return [];
  }

  const accepted = new Set<string>();
  for (const value of urls) {
    const normalized = value.trim();
    const identities = profileIdentityCandidates(normalized);
    if (
      identities === 'opaque-authority' ||
      identities.some((identity) =>
        brandIdentities.some((brandIdentity) =>
          profileMatchesBrandIdentity(identity, brandIdentity)
        )
      )
    ) {
      accepted.add(normalized);
    }
  }
  return [...accepted];
}
