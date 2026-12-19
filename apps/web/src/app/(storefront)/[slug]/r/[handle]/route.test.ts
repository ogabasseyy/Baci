import { expect, it } from 'vitest';
import { GET } from './route';

it('accepts the custom domain rewrite and gives the buyer a temporary code', async () => {
  const result = await GET(new Request('https://ogabassey.com/r/ada'), {
    params: Promise.resolve({ slug: 'ogabassey.com', handle: 'ada' }),
  });
  expect(result.status).toBe(303);
  expect(result.headers.get('set-cookie')).toContain('oga_gift=ADA');
});
it('rejects other merchants', async () => {
  expect(
    (
      await GET(new Request('https://example.org/r/ada'), {
        params: Promise.resolve({ slug: 'other', handle: 'ada' }),
      })
    ).status
  ).toBe(404);
});
