import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createJumiaOrderSyncPost } from '@/app/api/cron/jumia-order-sync/job-handler';
import {
  createQuery,
  createSupabaseMock,
  item,
  order,
} from './order-sync.test-helpers';
import type { MarketplaceIntegrationRow } from './order-sync-mappers';
import type { JumiaMerchantNotificationSender } from './order-sync-operations';
import { runJumiaWebOrderSync } from './web-order-sync';
import type { JumiaWebOrderCredentialScope } from './web-order-sync-credential';
import type { JumiaWebOrderSyncTransportPorts } from './web-order-sync-transport';

vi.mock('@/env', () => ({}));
vi.mock('@/lib/logger', () => ({
  logger: { error: vi.fn(), info: vi.fn(), warn: vi.fn() },
}));

const integration = {
  id: 'integration-1',
  merchant_id: 'merchant-1',
  shop_id: 'shop-1',
  country_code: 'NG',
  marketplace_key: 'oauth',
  connection_method: 'oauth',
  jumia_authorization_id: null,
  last_sync_at: '2026-04-25T07:00:00.000Z',
  sync_config: { orders: true },
};

const emptyPage = { orders: [], isLastPage: true };
const firstPage = { orders: [order], isLastPage: false, nextToken: 'next+=&' };
const orderItems = {
  orderId: order.id,
  orderNumber: order.number,
  items: [item],
};

function setup(
  options: {
    credential?: Record<string, unknown>;
    integrations?: MarketplaceIntegrationRow[];
    processOrder?: boolean;
    refreshAuthority?: JumiaWebOrderSyncTransportPorts['prepareOAuthRefresh'];
    expireCredential?: boolean;
  } = {}
) {
  const cursor = { update: vi.fn(async (_update: unknown) => true) };
  const selectActiveIntegrations = vi.fn(async () =>
    (options.integrations ?? [integration]).map((row) => ({
      row: { ...row, platform: 'jumia' as const, is_active: true as const },
      environment: 'staging' as const,
      compareAndSetCursor: (update: unknown) => cursor.update(update),
    }))
  );
  const cache = createQuery({ error: null }, { terminalUpsert: true });
  const marker = createQuery({
    data: { jumia_order_id: order.id },
    error: null,
  });
  const canonical = createQuery({
    data: {
      id: 'canonical-1',
      external_id: order.id,
      tracking_token: 'synthetic-tracking',
    },
    error: null,
  });
  const absent = () => createQuery({ data: [], error: null });
  const supabase = createSupabaseMock(
    {
      jumia_orders: options.processOrder ? [absent(), cache, marker] : [],
      orders: options.processOrder ? [absent(), canonical] : [],
      push_notification_attempts: options.processOrder
        ? [
            createQuery({ data: [], error: null }, { terminalIn: true }),
            createQuery({ data: [], error: null }, { terminalEqCall: 3 }),
          ]
        : [],
    },
    options.processOrder ? { replace_order_items: [{ error: null }] } : {}
  );

  const events: string[] = [];
  const sendNotification = vi
    .fn<JumiaMerchantNotificationSender>()
    .mockResolvedValue({ sent: 1, failed: 0, errors: [] });
  const loadCredential = vi.fn(
    async (scope: JumiaWebOrderCredentialScope, _signal: AbortSignal) => ({
      scope: { ...scope, ...options.credential },
      version: 'synthetic-v1',
      accessToken: 'synthetic-access',
      tokenExpiresAt: options.expireCredential ? 0 : Date.now() + 86_400_000,
    })
  );
  const sendVendorRead =
    vi.fn<(url: string, init: RequestInit) => Promise<Response>>();
  const sendTokenRefresh =
    vi.fn<(url: string, init: RequestInit) => Promise<Response>>();
  let refreshState: 'open' | 'held' | 'persisted' = 'open';
  const releaseBeforeSend = vi.fn(async () => {
    refreshState = 'open';
  });
  const persistConfirmed = vi.fn(
    async (_credentials: {
      accessToken: string;
      refreshToken: string;
      tokenExpiresAt: number;
    }) => {
      refreshState = 'persisted';
      events.push('persisted');
      return 'synthetic-v2';
    }
  );
  const prepareOAuthRefresh = vi.fn<
    JumiaWebOrderSyncTransportPorts['prepareOAuthRefresh']
  >(
    options.refreshAuthority ??
      (async () => {
        if (refreshState !== 'open') return null;
        refreshState = 'held';
        return {
          clientId: 'synthetic-client-id',
          refreshToken: 'synthetic-refresh',
          releaseBeforeSend,
          persistConfirmed,
        };
      })
  );
  const reserveVendorSlot = vi.fn(async (_options: { signal: AbortSignal }) => {
    events.push('reserve');
    let used = false;
    return {
      consume: () => {
        events.push('consume');
        if (used) throw new Error('synthetic permit consumed twice');
        used = true;
        return true;
      },
    } as { consume: () => boolean } | null;
  });
  const controller = new AbortController();
  const run = (
    scope: Parameters<typeof runJumiaWebOrderSync>[0] = {
      environment: 'staging',
      signal: controller.signal,
    }
  ) =>
    runJumiaWebOrderSync(scope, {
      supabase,
      selectActiveIntegrations,
      loadCredential,
      sendNotification,
      reserveVendorSlot,
      sendVendorRead,
      sendTokenRefresh,
      prepareOAuthRefresh,
    });
  return {
    run,
    supabase,
    loadCredential,
    sendNotification,
    cursor,
    selectActiveIntegrations,
    canonical,
    cache,
    marker,
    prepareOAuthRefresh,
    releaseBeforeSend,
    persistConfirmed,
    events,
    reserveVendorSlot,
    sendVendorRead,
    sendTokenRefresh,
    controller,
  };
}

describe('Web Jumia order-sync composition', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new Error('Real network is forbidden in this fixture');
      })
    );
  });

  afterEach(() => {
    const observed = vi.mocked(globalThis.fetch).mock.calls.length;
    vi.unstubAllGlobals();
    expect(observed).toBe(0);
  });

  it('charges each page and item read once and performs existing canonical/cache/notification work', async () => {
    const job = setup({ processOrder: true });
    const replies = [firstPage, emptyPage, orderItems];
    job.sendVendorRead.mockImplementation(async (url) => {
      job.events.push(new URL(url).pathname);
      return Response.json(replies.shift());
    });
    const handler = createJumiaOrderSyncPost({
      enabled: () => true,
      getCronSecret: () => 'synthetic-secret',
      getEnvironment: () => 'staging',
      run: job.run,
    });

    const response = await handler(
      new Request('https://web.example.test/api/cron/jumia-order-sync', {
        method: 'POST',
        headers: { authorization: 'Bearer synthetic-secret' },
      })
    );

    expect(response.status).toBe(200);
    expect(job.events).toEqual([
      'reserve',
      'consume',
      '/orders',
      'reserve',
      'consume',
      '/orders',
      'reserve',
      'consume',
      '/orders/items',
    ]);
    const [listing, continuation, items] = job.sendVendorRead.mock.calls;
    const firstListing = new URL(listing?.[0] ?? '');
    expect(`${firstListing.origin}${firstListing.pathname}`).toBe(
      'https://vendor-api-staging.jumia.com/orders'
    );
    expect(Object.fromEntries(firstListing.searchParams)).toEqual({
      updatedAfter: '2026-04-25T06:50:00Z',
      updatedBefore: expect.stringMatching(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/),
      shopId: 'shop-1',
      size: '100',
    });
    expect(new URL(continuation?.[0] ?? '').searchParams.get('nextToken')).toBe(
      'next+=&'
    );
    expect(items?.[0]).toBe(
      'https://vendor-api-staging.jumia.com/orders/items?orderId=jumia-order-1'
    );
    for (const [, init] of job.sendVendorRead.mock.calls) {
      expect(init).toEqual(
        expect.objectContaining({
          method: 'GET',
          redirect: 'error',
          cache: 'no-store',
        })
      );
      expect(new Headers(init.headers).get('authorization')).toBe(
        'Bearer synthetic-access'
      );
    }
    expect(job.sendTokenRefresh).not.toHaveBeenCalled();
    expect(job.canonical.insert).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        merchant_id: 'merchant-1',
        external_id: order.id,
      })
    );
    expect(job.cache.upsert).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ baci_order_id: 'canonical-1' }),
      { onConflict: 'jumia_order_id' }
    );
    expect(job.sendNotification).toHaveBeenCalledExactlyOnceWith(
      'merchant-1',
      'Jumia Order',
      expect.stringContaining('Order #12345'),
      expect.objectContaining({ order_id: 'canonical-1' }),
      'orders',
      undefined
    );
    expect(job.marker.update).toHaveBeenCalledExactlyOnceWith({
      notification_sent: true,
    });
    expect(job.cursor.update).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        last_sync_at: expect.any(String),
        sync_error: null,
      })
    );
  });

  it('does not persist any listing cursor when quota denies a later page', async () => {
    const job = setup();
    job.reserveVendorSlot
      .mockImplementationOnce(async () => ({ consume: () => true }))
      .mockResolvedValueOnce(null);
    job.sendVendorRead.mockResolvedValueOnce(Response.json(firstPage));

    expect(await job.run()).toEqual({ failed: true, stockHeld: 0 });
    expect(job.sendVendorRead).toHaveBeenCalledTimes(1);
    expect(job.cursor.update).toHaveBeenCalledExactlyOnceWith({
      sync_error: expect.stringContaining('not attempted'),
    });
    expect(job.supabase.from).not.toHaveBeenCalledWith('orders');
  });

  it('stops the whole filtered listing before imports when a later page excludes the requested shop', async () => {
    const job = setup({ processOrder: true });
    const otherShopOrder = {
      ...order,
      id: 'synthetic-foreign-order',
      shopIds: ['synthetic-foreign-shop'],
    };
    job.sendVendorRead
      .mockResolvedValueOnce(Response.json(firstPage))
      .mockResolvedValueOnce(
        Response.json({ orders: [otherShopOrder], isLastPage: true })
      )
      .mockResolvedValueOnce(Response.json(orderItems));

    const result = await job.run();

    expect(
      job.sendVendorRead.mock.calls.map(([url]) => new URL(url).pathname)
    ).toEqual(['/orders', '/orders']);
    expect(result).toEqual({ failed: true, stockHeld: 0 });
    expect(job.sendTokenRefresh).not.toHaveBeenCalled();
    expect(job.supabase.from).not.toHaveBeenCalledWith('orders');
    expect(job.supabase.from).not.toHaveBeenCalledWith('jumia_orders');
    expect(job.sendNotification).not.toHaveBeenCalled();
    expect(job.cursor.update).toHaveBeenCalledExactlyOnceWith({
      sync_error: 'Jumia API Error (502): Invalid order read response',
    });
  });

  it('does not advance past an order whose item request was denied', async () => {
    const job = setup({ processOrder: true });
    job.reserveVendorSlot
      .mockImplementationOnce(async () => ({ consume: () => true }))
      .mockResolvedValueOnce({ consume: () => false });
    job.sendVendorRead.mockResolvedValueOnce(
      Response.json({ orders: [order], isLastPage: true })
    );

    expect(await job.run()).toEqual({ failed: true, stockHeld: 0 });
    expect(job.sendVendorRead).toHaveBeenCalledTimes(1);
    expect(job.cursor.update).toHaveBeenCalledExactlyOnceWith({
      fullFailure: expect.objectContaining({ count: 1 }),
      sync_error: expect.stringContaining('cursor not advanced'),
    });
    expect(job.canonical.insert).not.toHaveBeenCalled();
  });

  it('does not consume a permit or send after cancellation during reservation', async () => {
    const job = setup({
      integrations: [
        integration,
        { ...integration, id: 'integration-2', merchant_id: 'merchant-2' },
      ],
    });
    const consume = vi.fn(() => true);
    job.reserveVendorSlot.mockImplementationOnce(async () => {
      job.controller.abort();
      return { consume };
    });

    expect(await job.run()).toEqual({ failed: true, stockHeld: 0 });
    expect(consume).not.toHaveBeenCalled();
    expect(job.sendVendorRead).not.toHaveBeenCalled();
    expect(job.cursor.update).not.toHaveBeenCalled();
    expect(job.supabase.from).not.toHaveBeenCalledWith(
      'marketplace_integrations'
    );
    expect(job.loadCredential).toHaveBeenCalledTimes(1);
  });

  it('does not start notification or cursor writes after cancellation during the cache upsert', async () => {
    const job = setup({ processOrder: true });
    job.sendVendorRead
      .mockResolvedValueOnce(
        Response.json({ orders: [order], isLastPage: true })
      )
      .mockResolvedValueOnce(Response.json(orderItems));
    job.cache.upsert.mockImplementationOnce(async () => {
      job.controller.abort();
      return { error: null };
    });

    expect(await job.run()).toEqual({ failed: true, stockHeld: 0 });
    expect(job.cache.upsert).toHaveBeenCalledTimes(1);
    expect(job.supabase.from).not.toHaveBeenCalledWith(
      'push_notification_attempts'
    );
    expect(job.sendNotification).not.toHaveBeenCalled();
    expect(job.cursor.update).not.toHaveBeenCalled();
  });

  it('allows a single read reattempt after one separate unmetered token refresh', async () => {
    const job = setup();
    job.sendVendorRead
      .mockImplementationOnce(async () => {
        job.events.push('read-401');
        return new Response('private upstream body', { status: 401 });
      })
      .mockImplementationOnce(async () => {
        job.events.push('read-reattempt');
        return new Response(null, { status: 401 });
      });
    job.sendTokenRefresh.mockImplementationOnce(async () => {
      job.events.push('token');
      return Response.json({
        access_token: 'rotated-synthetic-access',
        expires_in: 3600,
        token_type: 'Bearer',
      });
    });

    expect(await job.run()).toEqual({ failed: true, stockHeld: 0 });
    expect(job.events).toEqual([
      'reserve',
      'consume',
      'read-401',
      'token',
      'persisted',
      'reserve',
      'consume',
      'read-reattempt',
    ]);
    expect(
      new Headers(job.sendVendorRead.mock.calls[1]?.[1].headers).get(
        'authorization'
      )
    ).toBe('Bearer rotated-synthetic-access');
    expect(job.persistConfirmed).toHaveBeenCalledExactlyOnceWith({
      accessToken: 'rotated-synthetic-access',
      refreshToken: 'synthetic-refresh',
      tokenExpiresAt: expect.any(Number),
    });
    expect(job.prepareOAuthRefresh).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        merchantId: 'merchant-1',
        integrationId: 'integration-1',
        environment: 'staging',
        authorizationId: null,
      }),
      'synthetic-v1',
      expect.any(AbortSignal)
    );
    expect(job.sendTokenRefresh).toHaveBeenCalledExactlyOnceWith(
      'https://vendor-api-staging.jumia.com/token',
      expect.objectContaining({
        method: 'POST',
        redirect: 'error',
        cache: 'no-store',
      })
    );
    expect(job.cursor.update).toHaveBeenCalledExactlyOnceWith({
      sync_error: expect.not.stringContaining('private upstream body'),
    });
  });

  it('can release a fenced OAuth refresh only when aborted before the token dispatch', async () => {
    const job = setup({ expireCredential: true });
    const prepare = job.prepareOAuthRefresh.getMockImplementation();
    job.prepareOAuthRefresh.mockImplementationOnce(async (...args) => {
      const lease = await prepare?.(...args);
      job.controller.abort();
      return lease ?? null;
    });

    expect(await job.run()).toEqual({ failed: true, stockHeld: 0 });
    expect(job.releaseBeforeSend).toHaveBeenCalledTimes(1);
    expect(job.persistConfirmed).not.toHaveBeenCalled();
    expect(job.sendTokenRefresh).not.toHaveBeenCalled();
    expect(job.reserveVendorSlot).not.toHaveBeenCalled();
    expect(job.cursor.update).not.toHaveBeenCalled();
  });

  it('leaves an aborted post-dispatch OAuth refresh fenced across job runs', async () => {
    const job = setup({ expireCredential: true });
    job.sendTokenRefresh.mockImplementationOnce(async () => {
      job.controller.abort();
      throw new DOMException('ambiguous token outcome', 'AbortError');
    });

    expect(await job.run()).toEqual({ failed: true, stockHeld: 0 });
    expect(job.sendTokenRefresh).toHaveBeenCalledTimes(1);
    expect(job.releaseBeforeSend).not.toHaveBeenCalled();
    expect(job.persistConfirmed).not.toHaveBeenCalled();
    expect(job.reserveVendorSlot).not.toHaveBeenCalled();
    expect(job.cursor.update).not.toHaveBeenCalled();

    const next = setup({
      expireCredential: true,
      refreshAuthority: job.prepareOAuthRefresh,
    });
    expect(await next.run()).toEqual({ failed: true, stockHeld: 0 });
    expect(next.sendTokenRefresh).not.toHaveBeenCalled();
    expect(next.sendVendorRead).not.toHaveBeenCalled();
  });

  it('holds expired Self Authorization credentials without entering an OAuth lease or token send', async () => {
    const job = setup({
      integrations: [
        {
          ...integration,
          connection_method: 'self_authorization',
          jumia_authorization_id: 'authorization-1',
        },
      ],
      expireCredential: true,
    });
    expect(await job.run()).toEqual({ failed: true, stockHeld: 0 });
    expect(job.prepareOAuthRefresh).not.toHaveBeenCalled();
    expect(job.sendTokenRefresh).not.toHaveBeenCalled();
    expect(job.reserveVendorSlot).not.toHaveBeenCalled();
    expect(job.cursor.update).toHaveBeenCalledExactlyOnceWith({
      sync_error: expect.stringContaining('Self Authorization refresh held'),
    });
  });

  it('does not send if the reloaded credential scope disagrees with the selected integration', async () => {
    const job = setup({ credential: { shopId: 'replacement-shop' } });
    expect(await job.run()).toEqual({ failed: true, stockHeld: 0 });
    expect(job.reserveVendorSlot).not.toHaveBeenCalled();
    expect(job.sendVendorRead).not.toHaveBeenCalled();
    expect(job.sendTokenRefresh).not.toHaveBeenCalled();
    expect(job.cursor.update).toHaveBeenCalledExactlyOnceWith({
      sync_error: expect.stringContaining('scope'),
    });
  });

  it('does not copy a rejected credential error into the integration cursor or retry the fetch', async () => {
    const job = setup();
    job.loadCredential.mockRejectedValueOnce(
      new Error('private credential details')
    );
    expect(await job.run()).toEqual({ failed: true, stockHeld: 0 });
    expect(job.reserveVendorSlot).not.toHaveBeenCalled();
    expect(job.sendVendorRead).not.toHaveBeenCalled();
    expect(job.sendTokenRefresh).not.toHaveBeenCalled();
    expect(job.cursor.update).toHaveBeenCalledExactlyOnceWith({
      sync_error: 'Jumia order-sync credential unavailable',
    });
  });

  it('does not follow redirects or reattempt an indeterminate read failure', async () => {
    const job = setup();
    job.sendVendorRead.mockRejectedValueOnce(new Error('redirect blocked'));
    expect(await job.run()).toEqual({ failed: true, stockHeld: 0 });
    expect(job.reserveVendorSlot).toHaveBeenCalledTimes(1);
    expect(job.sendVendorRead).toHaveBeenCalledExactlyOnceWith(
      expect.stringMatching(
        /^https:\/\/vendor-api-staging\.jumia\.com\/orders\?/
      ),
      expect.objectContaining({ redirect: 'error' })
    );
    expect(job.sendTokenRefresh).not.toHaveBeenCalled();
    expect(job.cursor.update).toHaveBeenCalledExactlyOnceWith({
      sync_error: expect.stringContaining('failed after dispatch'),
    });
  });

  it.each([
    'stale',
    'lost acknowledgement',
  ])('does not replay a %s cursor write or fall back to the generic client', async (kind) => {
    const job = setup();
    job.sendVendorRead.mockResolvedValueOnce(Response.json(emptyPage));
    if (kind === 'stale') job.cursor.update.mockResolvedValueOnce(false);
    else job.cursor.update.mockRejectedValueOnce(new Error('indeterminate'));
    expect(await job.run()).toEqual({ failed: true, stockHeld: 0 });
    expect(job.cursor.update).toHaveBeenCalledTimes(1);
    expect(job.supabase.from).not.toHaveBeenCalledWith(
      'marketplace_integrations'
    );
  });

  it('rejects a conflicting integration owner before credential, cursor or order access', async () => {
    const job = setup({
      integrations: [
        integration,
        { ...integration, merchant_id: 'merchant-2' },
      ],
    });
    await expect(job.run()).rejects.toThrow();
    expect(job.loadCredential).not.toHaveBeenCalled();
    expect(job.cursor.update).not.toHaveBeenCalled();
    expect(job.supabase.from).not.toHaveBeenCalled();
  });

  it.each([
    undefined,
    null,
    '',
    '  ',
    42,
    'oauth',
    ' OAuth ',
  ])('rejects an unbound Self Authorization shop (%s) before processing even a good sibling', async (shop) => {
    const job = setup({
      integrations: [
        integration,
        {
          ...integration,
          id: 'integration-2',
          connection_method: 'self_authorization',
          jumia_authorization_id: 'grant-2',
          shop_id: shop as string | null,
        },
      ],
    });
    await expect(job.run()).rejects.toThrow();
    expect(job.loadCredential).not.toHaveBeenCalled();
    expect(job.reserveVendorSlot).not.toHaveBeenCalled();
    expect(job.supabase.from).not.toHaveBeenCalled();
    expect(job.cursor.update).not.toHaveBeenCalled();
  });

  it('rejects two merchants claiming one Self Authorization grant before opening either real shop', async () => {
    const first = {
      ...integration,
      connection_method: 'self_authorization',
      jumia_authorization_id: 'grant-1',
    };
    const job = setup({
      integrations: [
        first,
        {
          ...first,
          id: 'integration-2',
          merchant_id: 'merchant-2',
          shop_id: 'shop-2',
        },
      ],
    });
    await expect(job.run()).rejects.toThrow();
    expect(job.loadCredential).not.toHaveBeenCalled();
    expect(job.reserveVendorSlot).not.toHaveBeenCalled();
    expect(job.supabase.from).not.toHaveBeenCalled();
    expect(job.cursor.update).not.toHaveBeenCalled();
  });

  it('keeps two real shops on the same merchant grant filtered while the legacy OAuth placeholder stays unfiltered', async () => {
    const first = {
      ...integration,
      connection_method: 'self_authorization',
      marketplace_key: 'NG',
      jumia_authorization_id: 'grant-1',
    };
    const job = setup({
      integrations: [
        first,
        { ...first, id: 'integration-2', shop_id: 'shop-2' },
        { ...integration, id: 'integration-3', shop_id: null },
      ],
    });
    job.sendVendorRead.mockImplementation(async () => Response.json(emptyPage));
    expect(await job.run()).toEqual({ failed: false, stockHeld: 0 });
    expect(
      job.sendVendorRead.mock.calls.map(([url]) =>
        new URL(url).searchParams.get('shopId')
      )
    ).toEqual(['shop-1', 'shop-2', null]);
    expect(
      job.loadCredential.mock.calls.map(([scope]) => scope.shopId)
    ).toEqual(['shop-1', 'shop-2', 'oauth']);
  });

  it('selects only active Jumia rows in the trusted environment and stops on a cancelled discovery', async () => {
    const job = setup();
    job.selectActiveIntegrations.mockImplementationOnce(async () => {
      job.controller.abort();
      throw new Error('cancelled');
    });
    expect(await job.run()).toEqual({ failed: true, stockHeld: 0 });
    expect(job.selectActiveIntegrations).toHaveBeenCalledExactlyOnceWith(
      { platform: 'jumia', isActive: true, environment: 'staging' },
      job.controller.signal
    );
    expect(job.loadCredential).not.toHaveBeenCalled();
    expect(job.supabase.from).not.toHaveBeenCalled();
  });

  it.each([
    'platform',
    'inactive',
    'environment',
  ] as const)('rejects a returned %s mismatch without opening the selected integration', async (field) => {
    const job = setup();
    const selection = {
      row: {
        ...integration,
        platform: field === 'platform' ? 'other' : 'jumia',
        is_active: field !== 'inactive',
      },
      environment: field === 'environment' ? 'production' : 'staging',
      compareAndSetCursor: job.cursor.update,
    };
    job.selectActiveIntegrations.mockResolvedValueOnce([selection] as Awaited<
      ReturnType<typeof job.selectActiveIntegrations>
    >);
    await expect(job.run()).rejects.toThrow();
    expect(job.loadCredential).not.toHaveBeenCalled();
    expect(job.cursor.update).not.toHaveBeenCalled();
    expect(job.supabase.from).not.toHaveBeenCalled();
  });

  it('explicitly holds retained OAuth and self-authorized stock instead of invoking stock or feed calls', async () => {
    const job = setup({
      integrations: [
        { ...integration, sync_config: { orders: false, stock: true } },
        {
          ...integration,
          id: 'integration-2',
          connection_method: 'self_authorization',
          jumia_authorization_id: 'grant-2',
          sync_config: { orders: false, stock: true },
        },
        {
          ...integration,
          id: 'integration-3',
          sync_config: { orders: false, stock: false },
        },
      ],
    });

    expect(await job.run()).toEqual({ failed: false, stockHeld: 2 });
    expect(job.supabase.from).not.toHaveBeenCalledWith(
      'marketplace_integrations'
    );
    expect(job.reserveVendorSlot).not.toHaveBeenCalled();
    expect(job.sendVendorRead).not.toHaveBeenCalled();
    expect(job.sendTokenRefresh).not.toHaveBeenCalled();
  });
});
