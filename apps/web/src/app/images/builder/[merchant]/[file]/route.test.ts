import { afterEach, expect, it, vi } from 'vitest';
import { GET } from './route';

const merchant = crypto.randomUUID();
const file = `${crypto.randomUUID()}.webp`;
const read = (owner: string, name: string) =>
  GET(new Request('https://example.test/'), {
    params: Promise.resolve({ merchant: owner, file: name }),
  });
afterEach(() => vi.unstubAllEnvs());
it('only redirects to the fixed public builder namespace', async () => {
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://media.example.test');
  const res = await read(merchant, file);
  expect(res.status).toBe(307);
  expect(res.headers.get('location')).toBe(
    `https://media.example.test/storage/v1/object/public/merchant-assets/${merchant}/builder/${file}`
  );
  for (const name of [
    `../${file}`,
    'https://example.org',
    `${file}.js`,
    `%2f${file}`,
  ])
    expect((await read(merchant, name)).status).toBe(404);
  expect((await read('..', file)).status).toBe(404);
});
