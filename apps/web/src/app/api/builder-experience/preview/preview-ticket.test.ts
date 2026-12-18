// @vitest-environment node

import { NextRequest } from 'next/server';
import { afterEach, expect, it, vi } from 'vitest';

vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    from: merchant.from,
    rpc: merchant.rpc,
    auth: {
      getUser: async () => ({
        data: { user: merchant.user ? { id: 'owner' } : null },
        error: null,
      }),
    },
  }),
}));
const merchant = vi.hoisted(() => ({
  owner: true,
  user: true,
  from: vi.fn(),
  rpc: vi.fn(),
}));
vi.mock('@/lib/get-merchant-for-api-request', () => ({
  getMerchantForApiRequest: async (
    _client: unknown,
    _user: string,
    options: { requestedMerchantId: string }
  ) => ({
    merchantId: options.requestedMerchantId,
    staffAccess: { isOwner: merchant.owner },
  }),
}));
vi.mock('@/lib/csrf', () => ({
  checkCsrfProtection: async () => ({ valid: true }),
}));

import { installExperienceOwnerRuntime } from '@/lib/experience/owner-runtime';
import { GET, POST } from './route';

afterEach(() => {
  vi.unstubAllEnvs();
  merchant.from.mockReset();
  merchant.rpc.mockReset();
});

const statusRequest = () =>
  new NextRequest(
    'https://builder-mcp.usebaci.com/api/builder-experience/preview?merchantId=10000000-0000-4000-8000-000000000001&bindingId=20000000-0000-4000-8000-000000000001'
  );

const launchRequest = () =>
  new NextRequest(
    'https://builder-mcp.usebaci.com/api/builder-experience/preview',
    {
      method: 'POST',
      body: JSON.stringify({
        merchantId: '10000000-0000-4000-8000-000000000001',
        buildId: '20000000-0000-4000-8000-000000000001',
        routeId: 'home',
      }),
    }
  );

const identity = {
  actorUserId: 'linked',
  connectionId: 'test-id',
  grantVersion: 1,
  scopes: new Set(['storefront.read', 'storefront.write'] as const),
  allowedMerchantIds: ['10000000-0000-4000-8000-000000000001'],
  allowCreateStore: false,
};
const scoped = vi.hoisted(() => vi.fn());
vi.mock('@/lib/supabase/scoped', () => ({ createScopedClient: scoped }));
it('only permits a verified, cookieless user bearer on the dedicated pilot and keeps the owner gate', async () => {
  const client = {
    auth: {
      getUser: vi.fn(async () => ({ data: { user: { id: 'linked' } } })),
    },
  };
  scoped.mockReturnValue(client);
  const createPreviewLaunch = vi.fn(async () => ({ bindingId: 'synthetic' }));
  const assertPreviewScope = vi.fn();
  const cleanup = installExperienceOwnerRuntime({
    createPreviewLaunch,
    assertPreviewScope,
    redeemPreviewTicket: async () => ({ token: 'linked-token', identity }),
  });
  try {
    const make = () => {
      const req = launchRequest();
      req.headers.set('Authorization', 'Bearer synthetic');
      return req;
    };
    expect((await POST(make())).status).toBe(401);
    vi.stubEnv('BUILDER_PRIVATE_PILOT', '1');
    for (const header of ['cookie', 'origin']) {
      const req = make();
      req.headers.set(header, 'untrusted');
      expect((await POST(req)).status).toBe(401);
    }
    expect(createPreviewLaunch).not.toHaveBeenCalled();
    expect((await POST(make())).status).toBe(200);
    expect(scoped).toHaveBeenCalledWith('linked-token');
    expect(client.auth.getUser).toHaveBeenCalledWith('linked-token');
    expect(assertPreviewScope).toHaveBeenCalledWith(
      '10000000-0000-4000-8000-000000000001',
      'linked'
    );
    expect(createPreviewLaunch).toHaveBeenCalledWith(
      expect.objectContaining({ supabase: client, identity }),
      expect.anything()
    );
  } finally {
    cleanup();
  }
});

it('verifies the redeemed session with Supabase and rejects bearer status requests', async () => {
  const { createServer } = await import('node:http');
  const requests: string[] = [];
  const server = createServer((req, res) => {
    requests.push(req.url ?? '');
    if (req.headers.authorization !== 'Bearer synthetic') {
      res.writeHead(401).end();
      return;
    }
    res.setHeader('Content-Type', 'application/json');
    res.end(
      JSON.stringify(
        req.url === '/auth/v1/user'
          ? { id: 'linked' }
          : req.url?.includes('/rpc/')
            ? true
            : [{ id: 'binding' }]
      )
    );
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const cleanup = installExperienceOwnerRuntime({
    createPreviewLaunch: vi.fn(async () => ({ bindingId: 'synthetic' })),
    assertPreviewScope: vi.fn(),
    redeemPreviewTicket: async () => ({ token: 'synthetic', identity }),
  });
  try {
    const address = server.address();
    if (!address || typeof address === 'string') throw Error('No port');
    vi.stubEnv('BUILDER_PRIVATE_PILOT', '1');
    vi.stubEnv('NEXT_PUBLIC_ROOT_DOMAIN', 'builder-mcp.usebaci.com');
    const { createScopedClient } = await vi.importActual<
      typeof import('@/lib/supabase/scoped')
    >('@/lib/supabase/scoped');
    vi.spyOn(await import('@/env'), 'getSupabaseUrl').mockReturnValue(
      `http://127.0.0.1:${address.port}`
    );
    vi.spyOn(await import('@/env'), 'getSupabaseAnonKey').mockReturnValue(
      'synthetic-anon'
    );
    scoped.mockImplementation(createScopedClient);
    const launch = launchRequest();
    const status = statusRequest();
    for (const request of [launch, status])
      request.headers.set('Authorization', 'Bearer synthetic');
    expect((await POST(launch)).status).toBe(200);
    const mixed = statusRequest();
    mixed.headers.set('cookie', 'session=synthetic');
    mixed.headers.set('authorization', 'Bearer unrelated');
    expect((await GET(mixed)).status).toBe(403);
    const response = await GET(status);
    expect(response.status).toBe(403);
    expect(requests.filter((path) => path === '/auth/v1/user').length).toBe(1);
  } finally {
    vi.restoreAllMocks();
    scoped.mockReset();
    cleanup();
    server.close();
    server.closeAllConnections();
  }
});
it.each([
  ['PREVIEW_BUSY', 503],
  ['INVALID_GRANT', 403],
  ['INVALID_TICKET', 403],
] as const)('maps %s without leaking broker details', async (message, status) => {
  vi.stubEnv('BUILDER_PRIVATE_PILOT', '1');
  const cleanup = installExperienceOwnerRuntime({
    assertPreviewScope: vi.fn(),
    createPreviewLaunch: vi.fn(),
    redeemPreviewTicket: async () => {
      throw Error(message);
    },
  });
  try {
    const request = launchRequest();
    request.headers.set('Authorization', 'Bearer synthetic');
    const response = await POST(request);
    expect(response.status).toBe(status);
    expect(await response.text()).not.toContain(message);
  } finally {
    cleanup();
  }
});
