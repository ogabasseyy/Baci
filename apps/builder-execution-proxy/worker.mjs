const executionOrigin = 'https://baci-builder-output.ogabassey-ai.workers.dev';
const origin = 'https://builder-output-origin.usebaci.com';
const previewOrigin = 'https://builder-mcp.usebaci.com';
const privatePath =
  /^\/resource\/[a-f0-9]{64}\/(index\.html|app\.(?:js|css)|assets\/[a-z0-9-]{1,80})$/;

const resourceMimeTypes = {
  'index.html': ['text/html'],
  'app.js': ['text/javascript'],
  'app.css': ['text/css'],
};
// Uploaded assets use PNG/WOFF2. Catalog previews retain the raster MIME
// accepted by worker-preview-image-fetcher.ts.
const imageMimeTypes = [
  'image/avif',
  'image/gif',
  'image/jpeg',
  'image/png',
  'image/webp',
];
const resourceDestinations = { 'app.js': 'script', 'app.css': 'style' };

const deliveryHeaders = [
  'access-control-allow-origin',
  'content-security-policy',
  'content-type',
  'cross-origin-embedder-policy',
  'cross-origin-resource-policy',
  'permissions-policy',
  'referrer-policy',
  'vary',
  'x-baci-output-digest',
  'x-content-type-options',
  'x-robots-tag',
];

function unavailable(status) {
  return new Response(null, {
    status,
    headers: { 'Cache-Control': 'private, no-store' },
  });
}

function hasSafeResourceHeaders(response, resource, destination) {
  const contentType = response.headers.get('content-type');
  if (!contentType || contentType.includes(',')) return false;
  const mime = contentType.split(';', 1)[0].trim().toLowerCase();
  const allowedTypes =
    resourceMimeTypes[resource] ??
    (destination === 'font' ? ['font/woff2'] : imageMimeTypes);
  return (
    allowedTypes.includes(mime) &&
    response.headers.get('x-content-type-options')?.toLowerCase() === 'nosniff'
  );
}

function hasFetchContext(request, mode, destination) {
  return (
    request.headers.get('sec-fetch-mode') === mode &&
    request.headers.get('sec-fetch-site') === 'cross-site' &&
    request.headers.get('sec-fetch-dest') === destination
  );
}

function hasSubresourceContext(request, resource, browserOrigin) {
  const destination = resourceDestinations[resource] ?? 'image';
  if (hasFetchContext(request, 'no-cors', destination)) return true;
  if (browserOrigin !== 'null') return false;
  return (
    hasFetchContext(request, 'cors', destination) ||
    (resource.startsWith('assets/') && hasFetchContext(request, 'cors', 'font'))
  );
}

function hasDocumentPolicy(response) {
  const policy = response.headers.get('content-security-policy');
  if (!policy || policy.includes(',')) return false;
  const directives = policy
    .split(';')
    .map((directive) => directive.trim().toLowerCase().split(/\s+/));
  const sandbox = directives.filter(([name]) => name === 'sandbox');
  const ancestors = directives.filter(([name]) => name === 'frame-ancestors');
  return (
    sandbox.length === 1 &&
    sandbox[0].length === 2 &&
    sandbox[0][1] === 'allow-scripts' &&
    ancestors.length === 1 &&
    ancestors[0].length === 2 &&
    ancestors[0][1] === previewOrigin
  );
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const match = privatePath.exec(url.pathname);
    if (
      request.method !== 'GET' ||
      url.origin !== executionOrigin ||
      url.username ||
      url.password ||
      // Inbound HTTP has no fragment, but a synthetic Request can carry one.
      url.hash ||
      url.search ||
      !match
    ) {
      return unavailable(404);
    }
    const resource = match[1];
    const isDocument = resource === 'index.html';
    const browserOrigin = request.headers.get('Origin');
    // Both CORS and no-CORS subresources carry Fetch Metadata. Opaque CORS
    // requests also send Origin: null. The delivery listener validates the ticket.
    if (browserOrigin !== null && browserOrigin !== 'null')
      return unavailable(404);
    if (isDocument) {
      if (!hasFetchContext(request, 'navigate', 'iframe'))
        return unavailable(404);
    } else if (!hasSubresourceContext(request, resource, browserOrigin)) {
      return unavailable(404);
    }
    if (
      typeof env.EXECUTION_ORIGIN_KEY !== 'string' ||
      !/^[A-Za-z0-9_-]{43}$/.test(env.EXECUTION_ORIGIN_KEY)
    ) {
      return unavailable(404);
    }
    try {
      const upstream = new URL(origin);
      upstream.pathname = url.pathname;
      const headers = new Headers({
        'X-Baci-Execution-Origin-Key': env.EXECUTION_ORIGIN_KEY,
      });
      if (browserOrigin === 'null') headers.set('Origin', 'null');
      const response = await fetch(upstream, {
        method: 'GET',
        headers,
        cache: 'no-store',
        redirect: 'manual',
        signal: request.signal,
      });
      if (response.status !== 200) {
        await response.body?.cancel();
        if (response.status === 404) return unavailable(404);
        if (response.status === 429 || response.status === 503)
          return unavailable(503);
        return unavailable(502);
      }
      if (
        !hasSafeResourceHeaders(
          response,
          resource,
          request.headers.get('sec-fetch-dest')
        ) ||
        (isDocument &&
          (!hasDocumentPolicy(response) ||
            response.headers.get('cross-origin-embedder-policy') !==
              'credentialless'))
      ) {
        await response.body?.cancel();
        return unavailable(502);
      }
      const output = new Headers({ 'Cache-Control': 'private, no-store' });
      for (const name of deliveryHeaders) {
        const value = response.headers.get(name);
        if (name === 'access-control-allow-origin') {
          if (isDocument || browserOrigin !== 'null' || value !== 'null')
            continue;
        }
        if (name === 'cross-origin-embedder-policy' && !isDocument) continue;
        if (value !== null) output.set(name, value);
      }
      return new Response(response.body, {
        status: response.status,
        headers: output,
      });
    } catch {
      return unavailable(502);
    }
  },
};
