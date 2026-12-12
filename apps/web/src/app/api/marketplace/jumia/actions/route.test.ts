import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { JumiaRetainedTransportError } from '@/lib/jumia/jumia-retained-transport';

const m = vi.hoisted(() => ({
  pack: vi.fn(),
  bind: vi.fn(),
  providers: vi.fn(),
  user: vi.fn(),
  client: vi.fn(),
  orderItems: vi.fn(),
  cancel: vi.fn(),
  readyToShip: vi.fn(),
  printLabels: vi.fn(),
  syncStatus: vi.fn(),
}));
vi.mock('@/lib/jumia/bind-retained-jumia-web-client', () => ({
  bindRetainedJumiaWebClient: m.bind,
}));
vi.mock('@/lib/jumia/fulfillment', () => ({
  packOrderV2: m.pack,
  readyToShip: m.readyToShip,
  printLabels: m.printLabels,
  cancelItems: m.cancel,
}));
vi.mock('@/lib/jumia/orders', () => ({
  getOrderItems: m.orderItems,
  getShipmentProviders: m.providers,
}));
vi.mock('./sync-jumia-action-status', () => ({
  updateJumiaActionOrderStatus: m.syncStatus,
}));
vi.mock('@/lib/jumia/client', () => ({
  JumiaClient: { forIntegration: m.client },
}));
vi.mock('@/lib/csrf', () => ({
  checkCsrfProtection: vi.fn(async () => ({ valid: true })),
}));
vi.mock('next/headers', () => ({ cookies: vi.fn(async () => ({})) }));
vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn(() => ({ auth: { getUser: m.user }, from: vi.fn() })),
}));
vi.mock('@/lib/get-merchant-for-api-request', () => ({
  getMerchantForApiRequest: vi.fn(async () => ({ merchantId: 'M' })),
  toUserAccess: vi.fn(() => ({})),
}));
vi.mock('@/lib/api-auth', () => ({ hasPermission: vi.fn(() => true) }));
vi.mock('@/lib/logger', () => ({
  logger: { error: vi.fn(), warn: vi.fn() },
}));

const nonPackActions = [
  ['ready_to_ship', m.readyToShip],
  ['print_label', m.printLabels],
  ['cancel', m.cancel],
] as const;
type Action = 'pack' | (typeof nonPackActions)[number][0];

function actionRequest(action: Action, itemIds?: string[]) {
  return new NextRequest('http://localhost', {
    method: 'POST',
    body: JSON.stringify({
      action,
      integrationId: '550e8400-e29b-41d4-a716-446655440000',
      orderId: 'ORDER-1',
      itemIds,
    }),
  });
}

async function postAction(action: Action, itemIds?: string[]) {
  const { POST } = await import('./route');
  return POST(actionRequest(action, itemIds));
}

describe('Jumia actions pack validation', () => {
  it('rejects a pack before the pack call when tracking code is required', async () => {
    m.user.mockResolvedValue({ data: { user: { id: 'U' } } });
    m.client.mockResolvedValue({});
    m.providers.mockResolvedValue({
      orderItems: [
        {
          id: 'ITEM-1',
          shipmentProviders: [{ id: 'SP-1', trackingCodeRequired: true }],
        },
      ],
    });
    const response = await postAction('pack', ['ITEM-1']);
    expect(response.status).toBe(400);
    expect(m.pack).not.toHaveBeenCalled();
  });
});

describe('Jumia actions all-items detection', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  async function postCancel(itemIds: string[]) {
    m.user.mockResolvedValue({ data: { user: { id: 'U' } } });
    m.client.mockResolvedValue({});
    m.orderItems.mockResolvedValue({
      items: [{ id: 'ITEM-1' }, { id: 'ITEM-2' }],
    });
    m.cancel.mockResolvedValue({
      success: { total: itemIds.length },
      error: { total: 0 },
    });
    m.syncStatus.mockResolvedValue({});
    return postAction('cancel', itemIds);
  }

  it('syncs order status when explicit IDs cover every provider item', async () => {
    const response = await postCancel(['ITEM-1', 'ITEM-2']);
    expect(response.status).toBe(200);
    expect(m.syncStatus).toHaveBeenCalledWith(
      expect.anything(),
      'ORDER-1',
      'M',
      'Cancelled'
    );
  });

  it('skips order status sync when explicit IDs are a subset', async () => {
    const response = await postCancel(['ITEM-1']);
    expect(response.status).toBe(200);
    expect(m.syncStatus).not.toHaveBeenCalled();
  });

  it("rejects explicit IDs that include another order's item", async () => {
    const response = await postCancel(['ITEM-1', 'ITEM-2', 'ITEM-OTHER-ORDER']);
    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toMatchObject({
      error: 'Some items do not belong to this order',
    });
    expect(m.cancel).not.toHaveBeenCalled();
    expect(m.syncStatus).not.toHaveBeenCalled();
  });

  it('fails closed when item ownership cannot be verified', async () => {
    m.user.mockResolvedValue({ data: { user: { id: 'U' } } });
    m.client.mockResolvedValue({});
    m.orderItems.mockRejectedValue(new Error('provider timeout'));
    m.cancel.mockResolvedValue({
      success: { total: 1 },
      error: { total: 0 },
    });
    const response = await postAction('cancel', ['ITEM-1']);

    expect(response.status).toBe(502);
    await expect(response.json()).resolves.toMatchObject({
      error: 'Unable to verify order items with Jumia. Try again.',
    });
    expect(m.cancel).not.toHaveBeenCalled();
    expect(m.syncStatus).not.toHaveBeenCalled();
  });

  it('preserves quota denial during explicit item verification without cancelling', async () => {
    const jumiaClient = { shopId: 'shop-1' };
    m.user.mockResolvedValue({ data: { user: { id: 'U' } } });
    m.client.mockResolvedValue(jumiaClient);
    m.bind.mockImplementationOnce((client, scope, signal) => {
      expect(client).toBe(jumiaClient);
      expect(scope).toBe('actions');
      expect(signal).toBe(request.signal);
      m.orderItems.mockRejectedValueOnce(
        new JumiaRetainedTransportError({
          phase: 'not-sent',
          reason: 'admission',
        })
      );
    });
    const { POST } = await import('./route');
    const request = actionRequest('cancel', ['ITEM-1']);
    m.orderItems.mockResolvedValue({ items: [{ id: 'ITEM-1' }] });
    m.cancel.mockResolvedValue({ success: { total: 1 }, error: { total: 0 } });

    const response = await POST(request);

    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({
      error: 'Unable to submit the Jumia action. No action was sent.',
    });
    expect(m.cancel).not.toHaveBeenCalled();
    expect(m.syncStatus).not.toHaveBeenCalled();
  });
});

describe('Jumia actions retained recovery', () => {
  const noSendError = {
    error: 'Unable to submit the Jumia action. No action was sent.',
  };
  const notSentFailure = () =>
    new JumiaRetainedTransportError({
      phase: 'not-sent',
      reason: 'admission',
    });
  const attemptedFailure = () =>
    new JumiaRetainedTransportError({
      phase: 'attempted',
      reason: 'transport',
    });

  beforeEach(() => {
    vi.clearAllMocks();
    m.user.mockResolvedValue({ data: { user: { id: 'U' } } });
    m.client.mockResolvedValue({});
    m.orderItems.mockResolvedValue({ items: [{ id: 'ITEM-1' }] });
    m.providers.mockResolvedValue({
      orderItems: [
        {
          id: 'ITEM-1',
          shipmentProviders: [{ id: 'SP-1', trackingCodeRequired: false }],
        },
      ],
    });
    m.pack.mockResolvedValue({ success: { total: 1, packages: [] } });
  });

  it.each([
    ['implicit order-items lookup', m.orderItems],
    ['shipment-provider discovery', m.providers],
  ])('reports no action was sent when %s fails', async (_label, read) => {
    read.mockRejectedValueOnce(attemptedFailure());

    const response = await postAction('pack');

    expect(response.status).toBe(502);
    expect(await response.json()).toEqual({
      error: 'Unable to prepare the Jumia action. No action was sent.',
    });
    expect(m.pack).not.toHaveBeenCalled();
    expect(m.syncStatus).not.toHaveBeenCalled();
  });

  it('warns operators to verify Jumia when the pack acknowledgment is lost', async () => {
    m.pack.mockRejectedValueOnce(attemptedFailure());

    const response = await postAction('pack');

    expect(response.status).toBe(502);
    expect(await response.json()).toEqual({
      error:
        'Jumia did not confirm this action. Check Jumia before trying again.',
    });
    expect(m.pack).toHaveBeenCalledTimes(1);
    expect(m.syncStatus).not.toHaveBeenCalled();
  });

  it('reports no action was sent when implicit item lookup is denied', async () => {
    m.orderItems.mockRejectedValueOnce(notSentFailure());

    const response = await postAction('ready_to_ship');

    expect(response.status).toBe(503);
    expect(await response.json()).toEqual(noSendError);
    expect(m.readyToShip).not.toHaveBeenCalled();
    expect(m.syncStatus).not.toHaveBeenCalled();
  });

  it.each([
    ...nonPackActions,
    ['pack', m.pack] as const,
  ])('reports no action was sent when %s submission is denied admission', async (action, mutation) => {
    mutation.mockRejectedValueOnce(notSentFailure());

    const response = await postAction(action, ['ITEM-1']);

    expect(response.status).toBe(503);
    expect(await response.json()).toEqual(noSendError);
    expect(mutation).toHaveBeenCalledTimes(1);
    expect(m.syncStatus).not.toHaveBeenCalled();
  });

  it.each(
    nonPackActions
  )('warns operators to verify Jumia after a lost %s acknowledgment', async (action, mutation) => {
    mutation.mockRejectedValueOnce(attemptedFailure());

    const response = await postAction(action, ['ITEM-1']);

    expect(response.status).toBe(502);
    expect(await response.json()).toEqual({
      error:
        'Jumia did not confirm this action. Check Jumia before trying again.',
    });
    expect(mutation).toHaveBeenCalledTimes(1);
    expect(m.syncStatus).not.toHaveBeenCalled();
  });
});
