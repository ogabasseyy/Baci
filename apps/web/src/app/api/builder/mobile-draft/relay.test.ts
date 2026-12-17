import { afterEach, expect, it, vi } from 'vitest';
import { relayMobileDraft } from './relay';

afterEach(() => {
  vi.unstubAllGlobals();
});
it('refuses cookie-only requests and non-JSON upstream failures', async () => {
  const fetcher = vi
    .fn()
    .mockResolvedValue(new Response('internal failure', { status: 502 }));
  vi.stubGlobal('fetch', fetcher);
  const req = new Request('https://usebaci.com', {
    headers: { cookie: 'ignored' },
  });
  expect((await relayMobileDraft(req, {})).status).toBe(503);
  expect(fetcher).not.toHaveBeenCalled();
  req.headers.set('authorization', 'Bearer synthetic');
  const response = await relayMobileDraft(req, {});
  expect(response.status).toBe(503);
  expect(await response.text()).not.toContain('internal failure');
});
