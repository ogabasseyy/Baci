import { afterEach, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import type { ApprovedFlow } from './onboarding-intent';
import { startDedicatedAuthorization } from './start-dedicated-authorization';

const id = '4'.repeat(32);
const flow = {
  intent: {
    authorizationUrl: 'https://project.supabase.co/auth/v1/oauth/authorize',
  },
} as ApprovedFlow;

afterEach(() => vi.unstubAllGlobals());

it('accepts only a redirect carrying one authorization ID to the branded consent page', async () => {
  const fetchMock = vi.fn<typeof fetch>();
  vi.stubGlobal('fetch', fetchMock);
  fetchMock.mockResolvedValueOnce(
    new Response(null, {
      status: 302,
      headers: {
        location: `https://usebaci.com/auth/builder-oauth/authorize?authorization_id=${id}`,
      },
    })
  );
  await expect(startDedicatedAuthorization(flow)).resolves.toBe(id);
  expect(fetchMock).toHaveBeenCalledWith(
    flow.intent.authorizationUrl,
    expect.objectContaining({ redirect: 'manual', cache: 'no-store' })
  );
  fetchMock.mockResolvedValueOnce(
    new Response(null, {
      status: 302,
      headers: {
        location: `https://other.example/auth/builder-oauth/authorize?authorization_id=${id}`,
      },
    })
  );
  await expect(startDedicatedAuthorization(flow)).resolves.toBeNull();
});
