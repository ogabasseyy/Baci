// @vitest-environment node

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const validAgenticPrivateJwk = JSON.stringify({
  alg: 'ES256',
  crv: 'P-256',
  d: 'private-key-material',
  kid: 'agentic-test-key',
  kty: 'EC',
  x: 'public-x-coordinate',
  y: 'public-y-coordinate',
});

function loadEnvModule() {
  vi.resetModules();
  return import('@/env');
}

describe('private Builder pilot environment boot', () => {
  beforeEach(() => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('GITHUB_ACTIONS', 'false');
    vi.stubEnv('GITHUB_REPOSITORY', '');
    vi.stubEnv('GITHUB_RUN_ID', '');
    vi.stubEnv('VERCEL', undefined);
    vi.stubEnv('VERCEL_ENV', undefined);
    vi.stubEnv('BUILDER_PRIVATE_PILOT', '1');
    vi.stubEnv('NEXT_PUBLIC_ROOT_DOMAIN', 'builder-mcp.usebaci.com');
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://supabase.example.com');
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY', 'anon-key');
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', undefined);
    vi.stubEnv('QUIZ_RPC_SERVER_SECRET', undefined);
    vi.stubEnv('SUPABASE_JWT_SECRET', undefined);
    vi.stubEnv('SUPABASE_AGENTIC_JWT_PRIVATE_JWK', undefined);
    vi.stubEnv('BACI_WORKER_PROFILE', undefined);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    vi.resetModules();
  });

  it('boots the dedicated production pilot without privileged credentials', async () => {
    const module = await loadEnvModule();
    expect(module.getSupabaseAnonKey()).toBe('anon-key');
    expect(module.env.NODE_ENV).toBe('production');
    expect(module.env.AI_CHAT_PROVIDER).toBe('auto');
    expect(module.getSupabaseServiceRoleKey).toThrow(
      'SUPABASE_SERVICE_ROLE_KEY is not defined'
    );

    vi.stubEnv('NEXT_PUBLIC_ROOT_DOMAIN', 'usebaci.com');
    await expect(loadEnvModule()).rejects.toThrow(
      'BUILDER_PRIVATE_PILOT requires the dedicated pilot host'
    );
  });

  it('rejects the pilot host without its exact flag before selecting the ordinary server environment', async () => {
    vi.stubEnv('BUILDER_PRIVATE_PILOT', undefined);
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'synthetic-service-role-key');

    await expect(loadEnvModule()).rejects.toThrow(
      'The dedicated pilot host requires BUILDER_PRIVATE_PILOT=1'
    );
  });

  it.each([
    ['VERCEL', '1'],
    ['VERCEL_ENV', 'production'],
  ])('rejects pilot mode in a Vercel %s deployment before waiving web credentials', async (name, value) => {
    vi.stubEnv(name, value);
    await expect(loadEnvModule()).rejects.toThrow(
      'The private builder pilot cannot run in a Vercel deployment'
    );
  });

  it.each([
    ['SUPABASE_SERVICE_ROLE_KEY', 'service-role-key'],
    ['SUPABASE_AGENTIC_JWT_PRIVATE_JWK', validAgenticPrivateJwk],
    ['SUPABASE_JWT_SECRET', 'legacy-test-secret'],
    ['QUIZ_RPC_SERVER_SECRET', 'quiz-test-secret'],
    ['KORAPAY_SECRET_KEY', 'pilot-reject-secret'],
    ['PAYSTACK_SECRET_KEY', 'pilot-reject-secret'],
    ['JUICYWAY_SECRET_KEY', 'pilot-reject-secret'],
    ['ZEPTOMAIL_TOKEN', 'pilot-reject-secret'],
    ['CLOUDFLARE_API_TOKEN', 'pilot-reject-secret'],
    ['ASC_API_PRIVATE_KEY', 'pilot-reject-secret'],
    ['GOOGLE_PLAY_SERVICE_ACCOUNT_JSON', 'pilot-reject-secret'],
    ['LLM_SERVER_BEARER', 'pilot-reject-secret'],
    ['OLLAMA_BASIC_AUTH', 'pilot-reject-secret'],
    ['OLLAMA_STOREFRONT_BASIC_AUTH', 'pilot-reject-secret'],
    ['PVB_SECRET_KEY', 'pilot-reject-secret'],
    ['MYCOVER_SECRET_KEY', 'pilot-reject-secret'],
    ['CRON_SECRET', 'pilot-reject-secret'],
    ['BACI_WORKER_PROFILE', 'hosted-savings-drafts'],
    ['AI_STOREFRONT_GENERATION_ENABLED', 'true'],
  ])('rejects %s in the dedicated production pilot', async (key, value) => {
    vi.stubEnv(key, value);

    await expect(loadEnvModule()).rejects.toThrow(
      `${key} is prohibited in the private builder pilot`
    );
  });
});
