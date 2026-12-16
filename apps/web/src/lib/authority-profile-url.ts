const GITHUB_HANDLE_REGEX = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?$/;
const CRUNCHBASE_SLUG_REGEX = /^[a-z0-9][a-z0-9-]{0,120}$/i;
const WIKIDATA_QID_REGEX = /^Q[1-9]\d*$/i;
const WIKIPEDIA_HOST_REGEX = /^[a-z]{2,3}(?:-[a-z]{2,8})?\.wikipedia\.org$/;
const WIKIPEDIA_DISALLOWED_NAMESPACE_REGEX =
  /^(?:special|talk|user|user_talk|wikipedia|wikipedia_talk|file|file_talk|help|category|template|portal|draft):/i;

export const AUTHORITY_PROFILE_KEYS = [
  'github',
  'crunchbase',
  'wikidata',
  'wikipedia',
] as const;

export type AuthorityProfilePlatform = (typeof AUTHORITY_PROFILE_KEYS)[number];

function normalizeGitHubUrl(input: string): string | undefined {
  if (/^https?:\/\//i.test(input)) {
    try {
      const url = new URL(input);
      const hostname = url.hostname.toLowerCase();
      if (hostname !== 'github.com' && hostname !== 'www.github.com') {
        return undefined;
      }
      if (url.search || url.hash) {
        return undefined;
      }
      const segments = url.pathname.split('/').filter(Boolean);
      if (segments.length !== 1) {
        return undefined;
      }
      const [handle] = segments;
      return handle && GITHUB_HANDLE_REGEX.test(handle)
        ? `https://github.com/${handle}`
        : undefined;
    } catch {
      return undefined;
    }
  }

  const handle = input.replace(/^@/, '');
  return GITHUB_HANDLE_REGEX.test(handle)
    ? `https://github.com/${handle}`
    : undefined;
}

function normalizeCrunchbaseUrl(input: string): string | undefined {
  if (/^https?:\/\//i.test(input)) {
    try {
      const url = new URL(input);
      const hostname = url.hostname.toLowerCase();
      if (hostname !== 'crunchbase.com' && hostname !== 'www.crunchbase.com') {
        return undefined;
      }
      if (url.search || url.hash) {
        return undefined;
      }
      const segments = url.pathname.split('/').filter(Boolean);
      if (
        segments.length !== 2 ||
        segments[0]?.toLowerCase() !== 'organization'
      ) {
        return undefined;
      }
      const slug = segments[1];
      return slug && CRUNCHBASE_SLUG_REGEX.test(slug)
        ? `https://www.crunchbase.com/organization/${slug.toLowerCase()}`
        : undefined;
    } catch {
      return undefined;
    }
  }

  return CRUNCHBASE_SLUG_REGEX.test(input)
    ? `https://www.crunchbase.com/organization/${input.toLowerCase()}`
    : undefined;
}

function normalizeWikidataUrl(input: string): string | undefined {
  if (/^https?:\/\//i.test(input)) {
    try {
      const url = new URL(input);
      const hostname = url.hostname.toLowerCase();
      if (hostname !== 'wikidata.org' && hostname !== 'www.wikidata.org') {
        return undefined;
      }
      if (url.search || url.hash) {
        return undefined;
      }
      const segments = url.pathname.split('/').filter(Boolean);
      if (
        segments.length !== 2 ||
        (segments[0]?.toLowerCase() !== 'wiki' &&
          segments[0]?.toLowerCase() !== 'entity')
      ) {
        return undefined;
      }
      const qid = segments[1];
      return qid && WIKIDATA_QID_REGEX.test(qid)
        ? `https://www.wikidata.org/wiki/${qid.toUpperCase()}`
        : undefined;
    } catch {
      return undefined;
    }
  }

  return WIKIDATA_QID_REGEX.test(input)
    ? `https://www.wikidata.org/wiki/${input.toUpperCase()}`
    : undefined;
}

function normalizeWikipediaUrl(input: string): string | undefined {
  if (!/^https?:\/\//i.test(input)) {
    return undefined;
  }

  try {
    const url = new URL(input);
    const hostname = url.hostname.toLowerCase();
    if (!WIKIPEDIA_HOST_REGEX.test(hostname) || url.search || url.hash) {
      return undefined;
    }
    if (!url.pathname.startsWith('/wiki/')) {
      return undefined;
    }
    const rawArticle = url.pathname.slice('/wiki/'.length).replace(/\/+$/, '');
    if (!rawArticle || rawArticle.startsWith('/')) {
      return undefined;
    }
    const decoded = decodeURIComponent(rawArticle);
    const normalizedTitle = decoded.trim().replace(/ +/g, '_');
    if (
      !normalizedTitle ||
      /\s/.test(normalizedTitle) ||
      WIKIPEDIA_DISALLOWED_NAMESPACE_REGEX.test(normalizedTitle)
    ) {
      return undefined;
    }
    const normalizedArticle = rawArticle
      .replace(/^(?:%20)+|(?:%20)+$/gi, '')
      .replace(/(?:%20)+/gi, '_');
    return normalizedArticle
      ? `https://${hostname}/wiki/${normalizedArticle}`
      : undefined;
  } catch {
    return undefined;
  }
}

export function normalizeAuthorityProfileUrl(
  input: string | undefined,
  platform: string
): string | undefined {
  const cleanInput = input?.trim();
  if (!cleanInput) {
    return undefined;
  }

  switch (platform) {
    case 'github':
      return normalizeGitHubUrl(cleanInput);
    case 'crunchbase':
      return normalizeCrunchbaseUrl(cleanInput);
    case 'wikidata':
      return normalizeWikidataUrl(cleanInput);
    case 'wikipedia':
      return normalizeWikipediaUrl(cleanInput);
    default:
      return undefined;
  }
}
