// @vitest-environment node
import { NextRequest } from 'next/server';
import { afterEach, beforeEach, vi } from 'vitest';

vi.mock('server-only', () => ({}));
const connectionId = '44444444-4444-4444-8444-444444444444';
const actor = '33333333-3333-4333-8333-333333333333';
beforeEach(() => {
  activity.mockResolvedValue({ data: true });
  grantCheck.mockResolvedValue({ data: true });
  vi.stubEnv('BACI_BUILDER_ONBOARDING_EMAIL', 'owner@example.com');
  vi.stubEnv('BACI_BUILDER_ONBOARDING_KEY', 'A'.repeat(43));
  vi.stubEnv('BACI_BUILDER_UPSTREAM_OAUTH_CLIENT_ID', buildId);
  vi.stubEnv('BACI_BUILDER_UPSTREAM_OAUTH_OWNER_ID', actor);
});
const activity = vi.hoisted(() => vi.fn());
const grantCheck = vi.hoisted(() => vi.fn());
const owner = vi.hoisted(() => vi.fn());
const user = vi.hoisted(() => vi.fn());
vi.mock('@/lib/get-merchant-for-api-request', () => ({
  getMerchantForApiRequest: owner,
}));
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    from: (table: string) => {
      const filters = new Map<string, string>();
      return {
        select: vi.fn().mockReturnThis(),
        eq(field: string, value: string) {
          filters.set(field, value);
          return this;
        },
        maybeSingle() {
          const store = filters.get('merchant_id');
          const id = filters.get('id');
          if (
            table === 'experience_builds' &&
            ((store === merchantId && (id === buildId || id === actor)) ||
              (store === buildId && id === buildId))
          )
            return {
              data: {
                build_digest: 'a'.repeat(64),
                experience_jobs: {
                  connection_id: connectionId,
                  grant_version: 1,
                },
              },
            };
          if (store !== merchantId) return { data: null };
          const bindingOwner =
            id === buildId ? actor : id === actor ? buildId : null;
          if (
            table === 'experience_preview_bindings' &&
            bindingOwner &&
            filters.get('actor_user_id') === bindingOwner
          )
            return { data: { id } };
          return { data: null };
        },
      };
    },
    rpc: async (name: string, args: unknown) =>
      name === 'experience_require_owner' ? grantCheck(args) : activity(args),
    auth: {
      getUser: user,
      getSession: async () => ({
        data: {
          session: {
            user: { id: actor },
            access_token: 'synthetic-rls',
            refresh_token: 'never-forward',
          },
        },
      }),
    },
  }),
}));
const merchantId = '11111111-1111-4111-8111-111111111111';
const buildId = '22222222-2222-4222-8222-222222222222';
const origin = 'https://builder-mcp.usebaci.com';
const endpoint = 'https://usebaci.com/auth/builder-oauth/preview-session';
const req = (
  method: string,
  params = '',
  headers: Record<string, string> = {}
) =>
  new NextRequest(endpoint + params, {
    method,
    headers: { origin, 'content-type': 'application/json', ...headers },
    ...(method === 'POST'
      ? { body: JSON.stringify({ merchantId, buildId }) }
      : {}),
  });
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.useRealTimers();
  vi.resetAllMocks();
});

const launchBody = {
  buildId,
  bindingId: buildId,
  src: 'https://example.com/resource/preview',
  merchantId,
  instanceId: buildId,
  nonce: buildId,
  canonicalBase: 'https://example.com',
  bootstrap: { catalog: { products: [] }, route: {}, capabilities: [] },
  routes: [{ path: '/', view: 'home' }],
  buildDigest: 'a'.repeat(64),
  expiresAt: Date.now() + 600000,
};

export {
  activity,
  actor,
  buildId,
  connectionId,
  endpoint,
  grantCheck,
  launchBody,
  merchantId,
  origin,
  owner,
  req,
  user,
};
