import { isCanonicalPilotOriginKey } from '../../packages/shared/src/experience/canonical-origin-key.mts';
import { hasPrivatePreviewFetchContext } from '../../packages/shared/src/experience/private-preview-fetch-context.mts';

const executionOrigin = 'https://baci-builder-output.ogabassey-ai.workers.dev';
const origin = 'https://builder-output-origin.usebaci.com';
const previewOrigin = 'https://builder-mcp.usebaci.com';
// Must match the sandbox document emitted by production preview-delivery.
const documentPolicy = `default-src 'none'; script-src ${executionOrigin}; style-src ${executionOrigin} 'unsafe-inline'; img-src ${executionOrigin}; font-src ${executionOrigin}; connect-src 'none'; worker-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors ${previewOrigin}; sandbox allow-scripts`;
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

const deliveryHeaders = [
  'access-control-allow-origin',
  'content-security-policy',
  'content-type',
  'cross-origin-embedder-policy',
  'cross-origin-resource-policy',
  'x-baci-output-digest',
  'x-content-type-options',
  'x-robots-tag',
];

function unavailable(status) {
  return new Response(null, {
    status,
    headers: {
      'Cache-Control': 'private, no-store',
      'Referrer-Policy': 'no-referrer',
      'X-Content-Type-Options': 'nosniff',
    },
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

function hasDocumentPolicy(response) {
  return response.headers.get('content-security-policy') === documentPolicy;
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
    if (
      !hasPrivatePreviewFetchContext(resource, (name) =>
        request.headers.get(name)
      )
    )
      return unavailable(404);
    if (!isCanonicalPilotOriginKey(env.EXECUTION_ORIGIN_KEY)) {
      return unavailable(404);
    }
    try {
      const upstream = new URL(origin);
      upstream.pathname = url.pathname;
      const headers = new Headers({
        'X-Baci-Execution-Origin-Key': env.EXECUTION_ORIGIN_KEY,
      });
      for (const name of [
        'Sec-Fetch-Dest',
        'Sec-Fetch-Mode',
        'Sec-Fetch-Site',
      ]) {
        const value = request.headers.get(name);
        if (value !== null) headers.set(name, value);
      }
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
        (!isDocument &&
          response.headers.get('cross-origin-resource-policy') !==
            'cross-origin') ||
        (isDocument &&
          (!hasDocumentPolicy(response) ||
            response.headers.get('cross-origin-embedder-policy') !==
              'credentialless'))
      ) {
        await response.body?.cancel();
        return unavailable(502);
      }
      // The response URL contains the private ticket. Set these policies at
      // the browser-facing boundary rather than inheriting the origin values.
      const output = new Headers({
        'Cache-Control': 'private, no-store',
        'Permissions-Policy':
          'camera=(), microphone=(), geolocation=(), payment=()',
        'Referrer-Policy': 'no-referrer',
        Vary: 'Origin',
      });
      for (const name of deliveryHeaders) {
        const value = response.headers.get(name);
        if (name === 'access-control-allow-origin') {
          if (isDocument || browserOrigin !== 'null' || value !== 'null')
            continue;
        }
        if (name === 'cross-origin-embedder-policy' && !isDocument) continue;
        // A subresource response does not govern the document's script policy.
        // Keep that policy only on the sandboxed HTML document.
        if (name === 'content-security-policy' && !isDocument) continue;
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
