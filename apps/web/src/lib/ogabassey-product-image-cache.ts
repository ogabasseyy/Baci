// A second edge miss can reach the same warm server. Keep at most 4 MiB of
// completed image bytes per instance. The CDN remains the shared cache.
const MAX_ENTRIES = 128;
const MAX_BYTES = 32 * 1024;
const TTL_MS = 5 * 60_000;
const entries = new Map<
  string,
  {
    bytes: Uint8Array<ArrayBuffer>;
    expires: number;
    headers: Headers;
  }
>();

export function readProductImage(key: string): Response | undefined {
  const entry = entries.get(key);
  if (!entry) return;
  if (Date.now() >= entry.expires) {
    entries.delete(key);
    return;
  }
  return new Response(entry.bytes, { headers: entry.headers });
}

function cacheableSize(response: Response): number {
  const { headers } = response;
  const size = Number(headers.get('content-length'));
  const age = Number(headers.get('age') ?? 0);
  // Only accept the public CDN's known immutable policy. Unknown directives,
  // varied responses and decoded/partial bodies must bypass this cache.
  if (
    response.status !== 200 ||
    response.redirected ||
    headers.get('content-type') !== 'image/avif' ||
    headers.get('cache-control') !== 'public, max-age=31536000, immutable' ||
    headers.has('set-cookie') ||
    headers.has('vary') ||
    headers.has('content-range') ||
    headers.has('content-encoding') ||
    !Number.isSafeInteger(age) ||
    age < 0 ||
    age + TTL_MS / 1000 >= 31536000 ||
    !Number.isSafeInteger(size) ||
    size < 12 ||
    size > MAX_BYTES
  )
    return 0;
  return size;
}

export function streamProductImage(
  key: string,
  upstream: Response,
  safeHeaders: Headers
) {
  const { body } = upstream;
  const size = cacheableSize(upstream);
  if (!body || !size || key.length > 2048) return body;

  // Forward each chunk immediately. Only a clean end of stream can publish
  // an entry, so disconnects, read failures and length mismatches stay misses.
  const bytes = new Uint8Array(size);
  let written = 0;
  return body.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        if (written + chunk.length <= size) bytes.set(chunk, written);
        written += chunk.length;
        controller.enqueue(chunk);
      },
      flush() {
        if (
          written !== size ||
          new TextDecoder().decode(bytes.subarray(4, 12)) !== 'ftypavif'
        )
          return;
        if (entries.size >= MAX_ENTRIES && !entries.has(key)) {
          const oldest = entries.keys().next().value;
          if (oldest !== undefined) entries.delete(oldest);
        }
        entries.set(key, {
          bytes,
          expires: Date.now() + TTL_MS,
          headers: new Headers(safeHeaders),
        });
      },
    })
  );
}
