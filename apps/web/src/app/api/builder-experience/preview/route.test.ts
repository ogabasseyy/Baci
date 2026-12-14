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

it('GET never launches; uninstalled POST503; installed POST calls owner-scoped runtime', async () => {
  const body = {
    merchantId: '10000000-0000-4000-8000-000000000001',
    buildId: '20000000-0000-4000-8000-000000000001',
    routeId: 'home',
  };
  const request = () =>
    new NextRequest('http://localhost/api/builder-experience/preview', {
      method: 'POST',
      body: JSON.stringify(body),
    });
  expect((await GET()).status).toBe(405);
  expect((await POST(request())).status).toBe(503);
  const createPreviewLaunch = vi.fn(async () => ({ launchRef: 'private-ref' }));
  const cleanup = installExperienceOwnerRuntime({ createPreviewLaunch });
  try {
    expect((await POST(request())).status).toBe(200);
    expect(createPreviewLaunch).toHaveBeenCalledOnce();
    merchant.owner = false;
    expect((await POST(request())).status).toBe(403);
    expect(createPreviewLaunch).toHaveBeenCalledOnce();
  } finally {
    merchant.owner = true;
    cleanup();
  }
});

it('denies staff status polling before querying private bindings', async () => {
  merchant.owner = false;
  try {
    const response = await GET(
      new NextRequest(
        'http://localhost/api/builder-experience/preview?merchantId=10000000-0000-4000-8000-000000000001&bindingId=20000000-0000-4000-8000-000000000001'
      )
    );
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ active: false });
  } finally {
    merchant.owner = true;
  }
});

it('authenticates malformed status requests before parsing their locator', async () => {
  merchant.user = false;
  try {
    expect((await GET()).status).toBe(403);
  } finally {
    merchant.user = true;
  }
});

it('applies the installed pilot owner fence to binding status', async () => {
  const assertPreviewScope = vi.fn(() => {
    throw Error('NOT_FOUND');
  });
  const cleanup = installExperienceOwnerRuntime({
    assertPreviewScope,
    createPreviewLaunch: vi.fn(),
  });
  try {
    const response = await GET(statusRequest());
    expect(response.status).toBe(403);
    expect(assertPreviewScope).toHaveBeenCalledWith(
      '10000000-0000-4000-8000-000000000001',
      'owner'
    );
  } finally {
    cleanup();
  }
});

it.each([
  [false, 'builder-mcp.usebaci.com'],
  [true, 'builder-mcp.usebaci.com'],
  [false, 'usebaci.com'],
] as const)('fails closed on the pilot without its owner fence (generic runtime: %s, host: %s)', async (genericRuntime, host) => {
  vi.stubEnv('BUILDER_PRIVATE_PILOT', '1');
  vi.stubEnv('NEXT_PUBLIC_ROOT_DOMAIN', host);
  const cleanup = genericRuntime
    ? installExperienceOwnerRuntime({ createPreviewLaunch: vi.fn() })
    : undefined;
  try {
    const response = await GET(statusRequest());

    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ active: false });
    expect(merchant.from).not.toHaveBeenCalled();
    expect(merchant.rpc).not.toHaveBeenCalled();
  } finally {
    cleanup?.();
  }
});

it('refuses pilot launch when the runtime lacks the pilot owner fence', async () => {
  vi.stubEnv('BUILDER_PRIVATE_PILOT', '1');
  const createPreviewLaunch = vi.fn();
  const cleanup = installExperienceOwnerRuntime({ createPreviewLaunch });
  try {
    expect((await POST(launchRequest())).status).toBe(503);
    expect(createPreviewLaunch).not.toHaveBeenCalled();
  } finally {
    cleanup();
  }
});

it('checks pilot owner scope before launch', async () => {
  vi.stubEnv('BUILDER_PRIVATE_PILOT', '1');
  const createPreviewLaunch = vi.fn(async () => ({ launchRef: 'private-ref' }));
  const assertPreviewScope = vi.fn(() => {
    throw Error('NOT_FOUND');
  });
  const cleanup = installExperienceOwnerRuntime({
    createPreviewLaunch,
    assertPreviewScope,
  });
  try {
    expect((await POST(launchRequest())).status).toBe(403);
    expect(assertPreviewScope).toHaveBeenCalledWith(
      '10000000-0000-4000-8000-000000000001',
      'owner'
    );
    expect(createPreviewLaunch).not.toHaveBeenCalled();
  } finally {
    cleanup();
  }
});

it('checks an owned binding through normal RLS without a runtime outside the pilot', async () => {
  vi.stubEnv('NEXT_PUBLIC_ROOT_DOMAIN', 'usebaci.com');
  const query = {
    select: vi.fn().mockReturnThis(),
    eq: vi.fn().mockReturnThis(),
    maybeSingle: vi
      .fn()
      .mockResolvedValue({ data: { id: 'owned' }, error: null }),
  };
  merchant.from.mockReturnValue(query);
  merchant.rpc.mockResolvedValue({ data: true, error: null });

  const request = statusRequest();
  const response = await GET(
    new NextRequest(
      `https://usebaci.com${request.nextUrl.pathname}${request.nextUrl.search}`
    )
  );

  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ active: true });
  expect(merchant.from).toHaveBeenCalledWith('experience_preview_bindings');
  expect(merchant.rpc).toHaveBeenCalledWith('experience_require_owner', {
    p_merchant: '10000000-0000-4000-8000-000000000001',
    p_connection: null,
    p_version: null,
  });
  expect(merchant.rpc).toHaveBeenLastCalledWith(
    'experience_preview_binding_active',
    {
      p_binding: '20000000-0000-4000-8000-000000000001',
    }
  );
});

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

it('denies an old owner’s binding even for the same merchant', async () => {
  const query = {
    select: vi.fn().mockReturnThis(),
    eq: vi.fn().mockReturnThis(),
    maybeSingle: async () => ({
      data: query.eq.mock.calls.some(
        ([key, value]) => key === 'actor_user_id' && value !== 'prior-owner'
      )
        ? null
        : { id: 'prior-binding' },
    }),
  };
  merchant.from.mockReturnValue(query);
  merchant.rpc.mockResolvedValue({ data: true, error: null });
  const response = await GET(statusRequest());
  expect(response.status).toBe(403);
  expect(query.eq).toHaveBeenCalledWith('actor_user_id', 'owner');
  expect(merchant.rpc).toHaveBeenCalledOnce();
});
