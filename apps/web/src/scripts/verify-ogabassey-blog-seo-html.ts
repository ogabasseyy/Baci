// Pure HTML/text parsing helpers for the OgaBassey blog SEO verifier. These are
// I/O-free so they can be unit-tested in isolation from the transport/CLI.

export interface ExpectedRouteText {
  description: string[];
  title: string[];
}

export function routePath(route: string, pathPrefix = ''): string {
  if (!pathPrefix) {
    return route;
  }
  // Normalize a slashless prefix (e.g. "ogabassey.com") to a leading-slash
  // path so the value stays a valid, comparable pathname.
  const normalizedPrefix = pathPrefix.startsWith('/')
    ? pathPrefix
    : `/${pathPrefix}`;
  return `${normalizedPrefix.replace(/\/$/, '')}${route}`;
}

export function extractTitle(html: string): string {
  return html.match(/<title>(.*?)<\/title>/is)?.[1]?.trim() ?? '';
}

export function extractMetaContent(html: string, name: string): string {
  const tagPattern = /<meta\b[^>]*>/gi;
  for (const [tag] of html.matchAll(tagPattern)) {
    const nameMatch = tag.match(/\bname=["']([^"']+)["']/i);
    if (nameMatch?.[1]?.toLowerCase() !== name.toLowerCase()) {
      continue;
    }
    return tag.match(/\bcontent=["']([^"']*)["']/i)?.[1]?.trim() ?? '';
  }
  return '';
}

export function hasDescription(html: string): boolean {
  return extractMetaContent(html, 'description').length >= 30;
}

export function extractCanonicalHref(html: string): string {
  const tag = html.match(/<link[^>]+rel=["']canonical["'][^>]*>/i)?.[0];
  if (!tag) {
    return '';
  }
  return tag.match(/\bhref=["']([^"']*)["']/i)?.[1]?.trim() ?? '';
}

// Validate the canonical points at the clean route path (and, when known, the
// expected host) with no query string, so a wrong self-canonical, a cross-host
// canonical, or a `?page=`/`?search=` canonical fails the check — not just a
// missing tag.
export function isCanonicalForRoute(
  canonicalHref: string,
  route: string,
  expectedHost?: string
): boolean {
  if (!canonicalHref || canonicalHref.includes('?')) {
    return false;
  }
  let canonicalPath = canonicalHref;
  let canonicalHost = '';
  try {
    const parsed = new URL(canonicalHref);
    canonicalPath = parsed.pathname;
    canonicalHost = parsed.host;
  } catch {
    // Relative href — no host to validate; fall through to the path check.
  }
  if (expectedHost && canonicalHost !== expectedHost) {
    return false;
  }
  return canonicalPath.replace(/\/$/, '') === route.replace(/\/$/, '');
}

export function hasJsonLd(html: string): boolean {
  return /<script[^>]+type=["']application\/ld\+json["'][^>]*>/i.test(html);
}

// A crawlable blog link may be absolute (/blog/foo) or relative — the author
// page renders `../<post-slug>` links that resolve to /blog/<post-slug>. Resolve
// each href against the checked route so relative links aren't false negatives.
export function hasBlogLinks(html: string, basePath = '/blog'): boolean {
  const base = new URL(basePath, 'https://verify.local');
  for (const match of html.matchAll(/href=["']([^"']+)["']/gi)) {
    const href = match[1];
    if (!href) {
      continue;
    }
    try {
      const resolved = new URL(href, base);
      if (
        resolved.pathname.includes('/blog/') &&
        resolved.pathname !== base.pathname
      ) {
        return true;
      }
    } catch {
      // Ignore unparseable hrefs (e.g. mailto:, javascript:).
    }
  }
  return false;
}

export function titleCaseRouteSegment(segment: string): string {
  return segment
    .split('-')
    .filter(Boolean)
    .map((word) => `${word.charAt(0).toUpperCase()}${word.slice(1)}`)
    .join(' ');
}

export function expectedRouteTextForRoute(route: string): ExpectedRouteText {
  const normalizedRoute = route.replace(/\/$/, '');
  if (normalizedRoute.startsWith('/blog/category/')) {
    const categoryLabel = titleCaseRouteSegment(
      normalizedRoute.split('/').at(-1) ?? ''
    );
    return { description: [categoryLabel], title: [categoryLabel] };
  }
  if (normalizedRoute.startsWith('/blog/author/')) {
    const authorName = titleCaseRouteSegment(
      normalizedRoute.split('/').at(-1) ?? ''
    );
    return { description: [authorName], title: [authorName] };
  }
  if (/^\/blog\/[^/]+$/.test(normalizedRoute)) {
    return { description: [], title: [] };
  }
  return { description: ['Ogabassey'], title: ['Blog'] };
}

export function containsAllText(value: string, needles: string[]): boolean {
  const normalizedValue = value.toLowerCase();
  return needles.every((needle) =>
    normalizedValue.includes(needle.toLowerCase())
  );
}

export function verifyBlogMetadata(
  html: string,
  route: string,
  userAgentName: string
): string {
  const title = extractTitle(html);
  const expected = expectedRouteTextForRoute(route);
  const context = `${userAgentName} ${route}`;
  if (!title || title === 'Ogabassey') {
    throw new Error(`${context}: generic or missing title: ${title}`);
  }
  if (!containsAllText(title, expected.title)) {
    throw new Error(`${context}: missing route-specific title text: ${title}`);
  }

  // A description streamed after the head does not pass the mobile SEO audit.
  const isArticle = /^\/blog\/[^/]+\/?$/.test(route);
  const head = html.match(/<head\b[^>]*>([\s\S]*?)<\/head>/i)?.[1] ?? '';
  const description = extractMetaContent(isArticle ? head : html, 'description');
  if (description.length < 30) {
    const location = isArticle ? ' in the document head' : '';
    throw new Error(`${context}: missing route description${location}`);
  }
  if (!containsAllText(description, expected.description)) {
    throw new Error(`${context}: missing route-specific description text`);
  }
  return title;
}

export function normalizeResponseHeaders(
  rawHeaders: NodeJS.Dict<string | string[]>
): Headers {
  const headers = new Headers();
  for (const [name, value] of Object.entries(rawHeaders)) {
    if (Array.isArray(value)) {
      for (const item of value) {
        headers.append(name, item);
      }
    } else if (value !== undefined) {
      headers.set(name, String(value));
    }
  }
  return headers;
}
