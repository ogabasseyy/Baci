import { beforeEach, expect, it, vi } from 'vitest';

const { set, redirect } = vi.hoisted(() => ({
  set: vi.fn(),
  redirect: vi.fn((target: string) => {
    throw new Error(target);
  }),
}));

vi.mock('server-only', () => ({}));
vi.mock('next/headers', () => ({ cookies: async () => ({ set }) }));
vi.mock('next/navigation', () => ({ redirect }));

const { continueBuilderOAuth } = await import('./continuation');
const localPath = '/auth/builder-oauth/continue';
const continuation = {
  kind: 'onboarding-callback' as const,
  value:
    'https://builder-auth.usebaci.com/upstream/callback?code=opaque&state=example',
  intent: 'signed-intent',
};

beforeEach(() => {
  vi.clearAllMocks();
});

it('stores the bound continuation in a short-lived host cookie before redirecting to a query-free local page', async () => {
  await expect(continueBuilderOAuth(continuation)).rejects.toThrow(localPath);
  expect(set).toHaveBeenCalledExactlyOnceWith(
    '__Host-baci-builder-continuation',
    JSON.stringify(continuation),
    { path: '/', secure: true, httpOnly: true, sameSite: 'lax', maxAge: 60 }
  );
  expect(set).toHaveBeenCalledBefore(redirect);
  expect(redirect).toHaveBeenCalledExactlyOnceWith(localPath);
});

it('does not redirect when continuation cookie persistence fails', async () => {
  set.mockImplementationOnce(() => {
    throw new Error('Cookie persistence failed');
  });
  await expect(continueBuilderOAuth(continuation)).rejects.toThrow(
    'Cookie persistence failed'
  );
  expect(redirect).not.toHaveBeenCalled();
});
