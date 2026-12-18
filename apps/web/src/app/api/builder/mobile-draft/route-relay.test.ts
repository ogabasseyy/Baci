import './route.test-support';
import { beforeEach, expect, it, vi } from 'vitest';
import { POST } from './route';

import { f, merchantId, save } from './route.test-support';

function request(data: object) {
  return POST(
    new Request('https://example.org', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ merchantId, ...data }),
    })
  );
}
beforeEach(() => {
  vi.resetAllMocks();
  f.owner.mockResolvedValue({ supabase: {} });
  f.current.mockResolvedValue({
    version: 8,
    baseDigest: 'hash',
    artifactId: 'id',
  });
});
it('forwards enabled owner requests only to the dedicated pilot with no ambient credentials', async () => {
  vi.stubEnv('BACI_MOBILE_PREVIEW_MERCHANT_ID', merchantId);
  const fetcher = vi
    .fn()
    .mockResolvedValue(
      Response.json({ version: 9 }, { headers: { 'set-cookie': 'bad=1' } })
    );
  vi.stubGlobal('fetch', fetcher);
  f.runtime.mockReturnValue(undefined);
  const send = () =>
    POST(
      new Request('https://usebaci.com/api/builder/mobile-draft', {
        method: 'POST',
        headers: {
          authorization: 'Bearer synthetic',
          cookie: 'private=1',
          'content-type': 'application/json',
        },
        body: JSON.stringify({ merchantId, ...save }),
      })
    );
  try {
    f.owner.mockRejectedValueOnce(Error());
    expect((await send()).status).toBe(403);
    expect(fetcher).not.toHaveBeenCalled();
    const result = await send();
    expect(await result.json()).toEqual({ version: 9 });
    expect(result.headers.has('set-cookie')).toBe(false);
    expect(fetcher).toHaveBeenCalledWith(
      'https://builder-mcp.usebaci.com/api/builder/mobile-draft',
      expect.objectContaining({
        method: 'POST',
        redirect: 'error',
        headers: {
          authorization: 'Bearer synthetic',
          'content-type': 'application/json',
        },
      })
    );
    expect(f.save).not.toHaveBeenCalled();
    fetcher.mockRejectedValueOnce(Error('network'));
    expect((await send()).status).toBe(503);
    vi.stubEnv('BACI_MOBILE_PREVIEW_MERCHANT_ID', crypto.randomUUID());
    expect((await send()).status).toBe(503);
    expect(fetcher).toHaveBeenCalledTimes(2);
  } finally {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  }
});

it('requires the pilot merchant and runtime scope and never relays a pilot request again', async () => {
  vi.stubEnv('BUILDER_PRIVATE_PILOT', '1');
  vi.stubEnv('BACI_MOBILE_PREVIEW_MERCHANT_ID', merchantId);
  const fetcher = vi.fn();
  vi.stubGlobal('fetch', fetcher);
  try {
    expect((await request(save)).status).toBe(503);
    f.runtime.mockReturnValue({
      captureMobileDraft: f.capture,
      assertPreviewScope: vi.fn().mockRejectedValue(Error()),
    });
    expect((await request(save)).status).toBe(403);
    vi.stubEnv('BACI_MOBILE_PREVIEW_MERCHANT_ID', crypto.randomUUID());
    expect((await request({ action: 'inspect' })).status).toBe(403);
    expect(fetcher).not.toHaveBeenCalled();
    expect(f.save).not.toHaveBeenCalled();
  } finally {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  }
});
