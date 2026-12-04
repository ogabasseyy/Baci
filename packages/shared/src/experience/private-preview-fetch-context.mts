const resourceDestinations: Partial<Record<string, 'script' | 'style'>> = {
  'app.js': 'script',
  'app.css': 'style',
};

type FetchContextHeader =
  | 'origin'
  | 'sec-fetch-site'
  | 'sec-fetch-mode'
  | 'sec-fetch-dest';

/**
 * Fetch Metadata constrains browser context. The origin still requires the
 * relay key and validates the ticket against its path and active binding.
 */
export function hasPrivatePreviewFetchContext(
  resource: string,
  readHeader: (name: FetchContextHeader) => string | string[] | null | undefined
) {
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
