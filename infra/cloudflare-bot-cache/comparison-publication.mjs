import {
  indexAge,
  maxRouteAge,
  origin,
  originOptions,
  publicationKey,
} from './constants/comparison-policy.mjs';
import { readBoundedBody } from './variant-cache.mjs';

function fresh(timestamp, ttl) {
  const age = Date.now() - timestamp;
  return Number.isSafeInteger(timestamp) && age >= -5000 && age < ttl;
}

function knownBuild(build) {
  return typeof build === 'string' && /^[A-Za-z0-9_-]{1,80}$/.test(build);
}

function validIndex(index, category, ttl = indexAge) {
  return (
    index?.version === 1 &&
    index.category === category &&
    fresh(index.generatedAt, ttl) &&
    typeof index.revision === 'string' &&
    /^[1-9]\d{0,19}$/.test(index.revision) &&
    Array.isArray(index.routes) &&
    index.routes.length > 0 &&
    index.routes.every(
      (route) =>
        typeof route === 'string' &&
        route.length <= 514 &&
        /^[a-z0-9_~-]+-vs-[a-z0-9_~-]+$/.test(route)
    )
  );
}

// Only a new authoritative origin response may advance this timestamp.
// Compare revisions are merchant-wide. The route lists remain per category.
function reuseRoutes(index, category, publication) {
  if (!validIndex(index, category, maxRouteAge)) return null;
  if (!knownBuild(index.build))
    return validIndex(index, category) ? index : null;
  if (
    !publication ||
    publication.build !== index.build ||
    publication.revision !== index.revision ||
    !fresh(publication.generatedAt, indexAge)
  )
    return null;
  return { ...index, generatedAt: publication.generatedAt };
}

function condition(object) {
  return object ? { etagMatches: object.etag } : { etagDoesNotMatch: '*' };
}

async function loadIndex(bucket, category, fetchImpl) {
  const key = `v1/index/${category}`;
  const [saved, stamp] = await Promise.all([
    bucket.get(key),
    bucket.get(publicationKey),
  ]);
  const publication = stamp && stamp.size <= 512 ? await stamp.json() : null;
  if (saved && saved.size <= 1024 * 1024) {
    const index = reuseRoutes(await saved.json(), category, publication);
    if (index) return index;
  }
  const request = new Request(
    `${origin}/api/storefront/comparison-index?category=${category}`,
    {
      headers: { accept: 'application/json' },
      redirect: 'manual',
      signal: AbortSignal.timeout(3500),
    }
  );
  const response = await fetchImpl(request, originOptions);
  if (
    response.status !== 200 ||
    response.headers.has('set-cookie') ||
    !response.headers.get('content-type')?.startsWith('application/json')
  )
    return null;
  const bytes = await readBoundedBody(response);
  if (!bytes) return null;
  const index = JSON.parse(new TextDecoder().decode(bytes));
  if (!validIndex(index, category)) return null;
  const { build, revision, generatedAt } = index;
  if (knownBuild(build)) {
    // A slower fill must never revive a superseded catalogue for other categories.
    if (
      publication &&
      (publication.generatedAt > generatedAt ||
        (publication.build === build &&
          BigInt(publication.revision) > BigInt(revision)))
    )
      return null;
    const updated = await bucket.put(
      publicationKey,
      JSON.stringify({ build, revision, generatedAt }),
      { onlyIf: condition(stamp) }
    );
    if (!updated) {
      // Concurrent cold fills can confirm the same merchant revision.
      // Never use a losing response against a different publication.
      const winner = await bucket.get(publicationKey);
      if (
        !winner ||
        winner.size > 512 ||
        !reuseRoutes(index, category, await winner.json())
      )
        return null;
    }
  }
  const stored = await bucket.put(key, bytes, { onlyIf: condition(saved) });
  if (stored) return index;
  const [winner, current] = await Promise.all([
    bucket.get(key),
    bucket.get(publicationKey),
  ]);
  if (!winner || winner.size > 1024 * 1024) return null;
  const routes = await winner.json();
  if (routes.build !== build || routes.revision !== revision) return null;
  return reuseRoutes(
    routes,
    category,
    current && current.size <= 512 ? await current.json() : null
  );
}

export async function publishedIndex(bucket, category, fetchImpl) {
  const index = await loadIndex(bucket, category, fetchImpl);
  if (!index || !validIndex(index, category)) return null;
  const version = knownBuild(index.build)
    ? [index.build, index.revision].join(':')
    : index.revision;
  return { version, routes: index.routes };
}
