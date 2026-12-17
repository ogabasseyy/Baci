import type Provider from 'oidc-provider';
import { expect, it, vi } from 'vitest';
import { isolateMuseSession } from './muse-session.ts';
import { museBuilderClient } from './pilot-policy.ts';

const uid = 'a'.repeat(43);
const incoming =
  '_session=prior; _session.sig=signed; _interaction_resume=safe; _session_other=keep';

function fixture(path: string, clientId: string, resumeCookie = uid) {
  const find = vi.fn(async () => ({ params: { client_id: clientId } }));
  const use = vi.fn();
  isolateMuseSession({ Interaction: { find }, use } as unknown as Provider);
  const ctx = {
    path,
    query: { client_id: museBuilderClient.id },
    cookies: { get: vi.fn(() => resumeCookie) },
    req: { headers: { cookie: incoming } },
    res: {
      getHeader: vi.fn(() => [
        '_session=new; Secure',
        '_session.sig=new; Secure',
        '_interaction_resume=ok; Secure',
      ]),
      setHeader: vi.fn(),
      removeHeader: vi.fn(),
    },
  };
  const run = () => use.mock.calls[0]?.[0](ctx, async () => {});
  return { ctx, run, find };
}

it.each([
  '/auth',
  `/auth/${uid}`,
])('isolates only the Muse provider session at %s', async (path) => {
  const { ctx, run } = fixture(path, museBuilderClient.id);
  await run();
  expect(ctx.req.headers.cookie.trim()).toBe(
    '_interaction_resume=safe; _session_other=keep'
  );
  expect(ctx.res.setHeader).toHaveBeenCalledWith('set-cookie', [
    '_interaction_resume=ok; Secure',
  ]);
});

it('uses the stored client on resume even with a Muse query parameter', async () => {
  const { ctx, run, find } = fixture(`/auth/${uid}`, 'baci-chatgpt-builder-v1');
  await run();
  expect(find).toHaveBeenCalledWith(uid);
  expect(ctx.req.headers.cookie).toBe(incoming);
  expect(ctx.res.setHeader).not.toHaveBeenCalled();
});

it('leaves mismatched resume cookies to the provider without reading a grant', async () => {
  const { ctx, run, find } = fixture(
    `/auth/${uid}`,
    museBuilderClient.id,
    'wrong'
  );
  await run();
  expect(ctx.cookies.get).toHaveBeenCalledWith('_interaction_resume', {
    signed: true,
  });
  expect(find).not.toHaveBeenCalled();
  expect(ctx.req.headers.cookie).toBe(incoming);
});
