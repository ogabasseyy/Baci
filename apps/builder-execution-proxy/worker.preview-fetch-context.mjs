const resourceDestinations = { 'app.js': 'script', 'app.css': 'style' };

/**
 * Fetch Metadata is context, not authorization. The origin must still require
 * the relay key and validate the ticket against its path and active binding.
 * @param {string} resource
 * @param {(name: string) => string | string[] | null | undefined} readHeader
 */
export function hasPrivatePreviewFetchContext(resource, readHeader) {
  if (readHeader('sec-fetch-site') !== 'cross-site') return false;

  const origin = readHeader('origin');
  if (origin !== null && origin !== undefined && origin !== 'null')
    return false;

  const mode = readHeader('sec-fetch-mode');
  const destination = readHeader('sec-fetch-dest');
  if (resource === 'index.html')
    return mode === 'navigate' && destination === 'iframe';

  const expected = resourceDestinations[resource] ?? 'image';
  if (mode === 'no-cors') return destination === expected;
  return (
    mode === 'cors' &&
    origin === 'null' &&
    (destination === expected ||
      (resource.startsWith('assets/') && destination === 'font'))
  );
}
