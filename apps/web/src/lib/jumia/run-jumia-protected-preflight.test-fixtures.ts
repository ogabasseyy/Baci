import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import { afterEach, beforeEach, expect, vi } from 'vitest';
import { jumiaAuthorizationCrypto } from './authorization-crypto';
import {
  ACCEPTED_TICKET,
  BATCH,
  ENROLLMENT_TICKET,
  INTEGRATION,
  NOW,
  ORIGIN,
  RESULT,
  shopResponse,
} from './jumia-preflight-proof-observation.test-fixtures';
import { runJumiaProtectedPreflight as run } from './run-jumia-protected-preflight';

type Local = NonNullable<Parameters<typeof run>[1]>;

const mock = vi.hoisted(() => ({
  cron: vi.fn(() => 'synthetic-cron'),
  key: vi.fn<() => string | undefined>(),
  signer: vi.fn(() => ({
    type: 'legacy-secret',
    secret: 'synthetic-signing-key',
  })),
  fetch: vi.fn<typeof fetch>(),
  wire: vi.fn<(url: string, init: RequestInit) => Promise<Response>>(),
}));
const POSTGREST = 'https://preflight-fixture.invalid/rest/v1/rpc/';
vi.mock('@/env', () => ({
  getCronSecret: mock.cron,
  getJumiaAuthorizationEncryptionKey: mock.key,
  getSupabaseAnonKey: () => 'synthetic-anon-key',
  getSupabaseUrl: () => 'https://preflight-fixture.invalid',
}));
vi.mock('@/lib/agentic/jwt-signing-material', () => ({
  getAgenticJwtSigningMaterial: mock.signer,
}));
vi.mock('./jumia-single-https-attempt', () => ({
  sendJumiaSingleHttpsAttempt: mock.wire,
}));

const rpc = {
  candidate: 'read_jumia_preflight_proof_candidate',
  begin: 'begin_jumia_preflight_shops_observation',
  credential: 'read_jumia_preflight_scheduler_credential',
  reserve: 'reserve_jumia_request_slot',
  record: 'record_jumia_preflight_shops_observation',
  stamp: 'stamp_jumia_preflight_proof',
  claim: 'claim_jumia_export_preflight',
  scope: 'resolve_jumia_preflight_claim_scope',
  finish: 'finish_jumia_export_preflight',
};
const singleAttemptRpcs = new Set([rpc.credential, rpc.reserve]);
const { merchantId, authorizationId, epochId, businessClientCode, shopId } =
  ACCEPTED_TICKET.scope;
const claim = {
  merchantId,
  authorizationId,
  integrationId: INTEGRATION,
  batchId: BATCH,
  itemId: '94a752e5-9bca-419a-8edc-9dd85c46dc08',
  environment: 'staging',
  businessClientCode,
  claimToken: '94a752e5-9bca-419a-8edc-9dd85c46dc09',
  generation: 2,
  deadline: '2026-12-03T09:01:00.000001+00:00',
  checkpoint: {
    scope: { bindingId: INTEGRATION, shopId, sellerSku: 'SKU/ +42' },
    pageCap: 32,
    successfulPages: 1,
    expectedCursor: 'cursor+/',
    tokenHistory: ['cursor+/'],
  },
};
const scope = {
  epochId,
  grantRevision: ACCEPTED_TICKET.grantRevision,
  tokenExpiresAt: '2026-12-03T09:05:00.123456+00:00',
};
const key = Buffer.alloc(32, 42).toString('base64');
const secrets = {
  clientId: 'synthetic-client-id',
  refreshToken: 'synthetic-refresh-token',
  accessToken: 'synthetic-access-token',
};
const clientKeyHash = createHash('sha256')
  .update(secrets.clientId)
  .digest('hex');
const projection = {
  merchantId,
  clientKeyHash,
  tokenExpiresAt: scope.tokenExpiresAt,
  credentialCiphertext: jumiaAuthorizationCrypto.encrypt(
    secrets,
    key,
    `${merchantId}:${clientKeyHash}`
  ),
};

function scenario(
  mode: Local['mode'] = 'accepted-proof',
  {
    pageScopeExpiresAt = claim.deadline,
    onKeyRead,
    onReserveReply,
  }: Readonly<{
    pageScopeExpiresAt?: string;
    onKeyRead?: () => void;
    onReserveReply?: () => void;
  }> = {}
) {
  const controller = new AbortController();
  const input = {
    headers: new Headers({
      authorization: 'Bearer synthetic-cron',
      'x-jumia-environment': 'production',
      'x-jumia-integration': BATCH,
      'x-jumia-mode': 'enrollment',
    }),
    environment: 'staging' as const,
    budget: { deadline: performance.now() + 2_000, signal: controller.signal },
  };
  const events: string[] = [];
  const selectEnrollmentIntegrationId = vi.fn(() => INTEGRATION);
  const send = vi.fn<Local['send']>((url) => {
    events.push('send');
    if (url === `${ORIGIN}/shops`) return Promise.resolve(shopResponse());
    const response = Response.json({
      products: [],
      isLastPage: true,
      nextToken: null,
    });
    return Promise.resolve(
      Object.defineProperty(response, 'url', { value: url })
    );
  });
  const local: Local =
    mode === 'enrollment'
      ? { mode, selectEnrollmentIntegrationId, send }
      : { mode, send };
  const ticket = mode === 'enrollment' ? ENROLLMENT_TICKET : ACCEPTED_TICKET;
  const scopeExpiresAt =
    mode === 'page' ? pageScopeExpiresAt : ticket.expiresAt;
  const replies: Record<string, unknown> = {
    [rpc.candidate]: ACCEPTED_TICKET.scope,
    [rpc.begin]: ticket,
    [rpc.reserve]: { granted: true },
    [rpc.record]: RESULT,
    [rpc.stamp]: true,
    [rpc.claim]: claim,
    [rpc.scope]: scope,
    [rpc.finish]: true,
  };
  let authoritativeRevision = '27';
  let onCredentialRead: (() => void) | undefined;
  mock.key.mockImplementation(() => {
    events.push('key');
    onKeyRead?.();
    return key;
  });
  const dispatch = vi.fn(
    (name: string, _args: unknown, claims: Record<string, unknown>) => {
      events.push(name);
      if (name === rpc.credential) {
        onCredentialRead?.();
        return claims.jumia_credential_read_grant_revision ===
          authoritativeRevision
          ? { ...projection, scopeExpiresAt }
          : null;
      }
      if (name === rpc.reserve) onReserveReply?.();
      return replies[name];
    }
  );
  const respond = (name: string, init?: RequestInit) => {
    expect(init?.method).toBe('POST');
    const headers = new Headers(init?.headers);
    const payload = headers.get('authorization')?.split('.')[1];
    if (!payload) throw new Error('Missing scoped JWT');
    const claims = JSON.parse(Buffer.from(payload, 'base64url').toString());
    return Promise.resolve(
      Response.json(
        dispatch(name, JSON.parse(String(init?.body ?? '{}')), claims)
      )
    );
  };
  mock.fetch.mockImplementation((url, init) => {
    const destination = String(url);
    const name = destination.slice(POSTGREST.length);
    if (
      !destination.startsWith(POSTGREST) ||
      singleAttemptRpcs.has(name) ||
      !Object.values(rpc).includes(name)
    ) {
      throw new Error('Unexpected network request');
    }
    return respond(name, init);
  });
  mock.wire.mockImplementation((url, init) => {
    const name = url.slice(POSTGREST.length);
    if (!url.startsWith(POSTGREST) || !singleAttemptRpcs.has(name)) {
      throw new Error('Unexpected single-attempt network request');
    }
    expect(init).toMatchObject({
      method: 'POST',
      redirect: 'error',
      cache: 'no-store',
      signal: expect.any(AbortSignal),
      body: name === rpc.reserve ? '{}' : expect.any(String),
    });
    return respond(name, init);
  });
  return {
    run,
    input,
    local,
    controller,
    events,
    send,
    dispatch,
    selectEnrollmentIntegrationId,
    setReply: (name: string, data: unknown) => {
      replies[name] = data;
    },
    setRevision: (revision: string) => {
      authoritativeRevision = revision;
    },
    setOnCredentialRead: (fn: () => void) => {
      onCredentialRead = fn;
    },
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers({
    toFake: ['performance', 'Date', 'setTimeout', 'clearTimeout'],
  });
  vi.setSystemTime(NOW);
  vi.stubGlobal('fetch', mock.fetch);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  for (const [url] of mock.fetch.mock.calls) {
    const destination = String(url);
    expect(destination.startsWith(POSTGREST)).toBe(true);
    expect(singleAttemptRpcs.has(destination.slice(POSTGREST.length))).toBe(
      false
    );
  }
  for (const [url] of mock.wire.mock.calls) {
    expect(url.startsWith(POSTGREST)).toBe(true);
    expect(singleAttemptRpcs.has(url.slice(POSTGREST.length))).toBe(true);
  }
});

export { claim, epochId, type Local, mock, rpc, scenario };
