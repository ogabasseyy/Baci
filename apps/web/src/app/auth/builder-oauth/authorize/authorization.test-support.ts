import { afterEach, beforeEach, vi } from 'vitest';

const {
  getUser,
  getAuthorizationDetails,
  approveAuthorization,
  denyAuthorization,
  getOrigin,
  setCookie,
  notFound,
  redirect,
} = vi.hoisted(() => ({
  getUser: vi.fn(),
  getAuthorizationDetails: vi.fn(),
  approveAuthorization: vi.fn(),
  denyAuthorization: vi.fn(),
  getOrigin: vi.fn(),
  setCookie: vi.fn(),
  notFound: vi.fn(() => {
    throw Error('not-found');
  }),
  redirect: vi.fn((target: string) => {
    throw Error(target);
  }),
}));

export {
  approveAuthorization,
  denyAuthorization,
  getAuthorizationDetails,
  getOrigin,
  getUser,
  redirect,
  setCookie,
};

vi.mock('server-only', () => ({}));
vi.mock('next/headers', () => ({
  cookies: async () => ({ set: setCookie }),
  headers: async () => new Headers({ origin: getOrigin() }),
}));
vi.mock('next/navigation', () => ({ notFound, redirect }));
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    auth: {
      getUser,
      oauth: {
        getAuthorizationDetails,
        approveAuthorization,
        denyAuthorization,
      },
    },
  }),
}));

export const authorizationId = 'abc123def456ghi789jkl012mno345pq';
const clientId = 'c913932b-a768-41a0-8c2a-9f749a63abee';
export const actorUserId = 'a6b7fb66-ced9-4eca-9373-3c543e031cd3';
export const otherId = 'e84bb1fa-2c5a-42cc-9432-dd43eb2ae48d';
export const callback = 'https://builder-auth.usebaci.com/upstream/callback';
export const upstream = 'https://project.supabase.co';
export const consentDetails = {
  authorization_id: authorizationId,
  redirect_uri: callback,
  client: { id: clientId, name: 'Upstream metadata' },
  user: { id: actorUserId, email: 'private@example.com' },
  scope: 'openid',
};

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv('BACI_BUILDER_UPSTREAM_OAUTH_CLIENT_ID', clientId);
  vi.stubEnv('BACI_BUILDER_UPSTREAM_OAUTH_OWNER_ID', actorUserId);
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', upstream);
  getOrigin.mockReturnValue('https://usebaci.com');
  getUser.mockResolvedValue({
    data: { user: { id: actorUserId } },
    error: null,
  });
  getAuthorizationDetails.mockResolvedValue({
    data: consentDetails,
    error: null,
  });
});

afterEach(() => vi.unstubAllEnvs());
