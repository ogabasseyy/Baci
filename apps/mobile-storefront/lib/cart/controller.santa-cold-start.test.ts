import type { CartItem } from '@/stores/cart-store.types';
import { createNativeCartController } from './controller';

jest.mock('expo/fetch', () => ({ fetch: jest.fn() }));
jest.mock('expo-secure-store', () => ({
  getItemAsync: jest.fn(),
  setItemAsync: jest.fn(),
  deleteItemAsync: jest.fn(),
}));

const merchant = '11111111-1111-4111-8111-111111111111';
const cartId = '22222222-2222-4222-8222-222222222222';
const existingProductId = '33333333-3333-4333-8333-333333333333';
const offeredProductId = '44444444-4444-4444-8444-444444444444';

const baseLine = {
  id: 'line-1',
  item: { productId: existingProductId },
  quantity: 1,
  catalogUnitPriceMinor: 500_000,
  unitPriceMinor: 500_000,
  lineTotalMinor: 500_000,
};

const baseSnapshot = {
  merchantId: merchant,
  cartId,
  version: 3,
  state: 'active' as const,
  currency: 'NGN',
  lines: [baseLine],
  subtotalMinor: 500_000,
  totalMinor: 500_000,
  estimatedTotals: false,
  expiresAt: '2099-01-01T00:00:00Z',
};

function makeColdStartController(pendingBody: unknown) {
  let pending: { actor: string; operationId: string; body: unknown } | null = {
    actor: 'guest',
    operationId: 'cold-santa-add',
    body: pendingBody,
  };
  const client = {
    bootstrap: jest.fn(),
    context: jest.fn(async () => ({ actor: 'guest', cartId })),
    read: jest.fn(),
    create: jest.fn(),
    command: jest.fn(),
    recoverCreation: jest.fn().mockResolvedValue(null),
  };
  const receipts = {
    read: jest.fn(async () => pending),
    save: jest.fn(async (_m: string, req: typeof pending) => {
      pending = req;
    }),
    clear: jest.fn(async (_m: string, opId: string) => {
      if (pending?.operationId === opId) pending = null;
    }),
  };
  const publish = jest.fn();
  const status = jest.fn();
  let opSeq = 0;
  const controller = createNativeCartController({
    merchantId: merchant,
    client,
    receipts,
    newOperationId: () => `next-op-${++opSeq}`,
    getLegacy: () => ({ items: [] as CartItem[], sharedCartRef: undefined }),
    repairLegacy: jest.fn(),
    onMergeConflicts: jest.fn(),
    loadProduct: async () => null,
    publish,
    status,
    isCurrent: () => true,
  });
  return { client, controller, publish, receipts };
}

function persistedBody() {
  return {
    kind: 'command' as const,
    cartId,
    input: {
      operationId: 'cold-santa-add',
      expectedVersion: 3,
      command: {
        type: 'add' as const,
        item: { productId: offeredProductId },
        quantity: 1,
        negotiatedUnitPriceMinor: 9_800_000,
        negotiationStatus: 'accepted' as const,
      },
    },
    exclusiveOffer: {
      productId: offeredProductId,
      currency: 'NGN',
      catalogUnitPriceMinor: 10_000_000,
      offeredUnitPriceMinor: 9_800_000,
      discounted: true,
      beforeLineIds: ['line-1'],
    },
  };
}

it('removes a normalized exclusive Santa add recovered after cold-start restart', async () => {
  const normalizedSnapshot = {
    ...baseSnapshot,
    version: 4,
    lines: [
      baseLine,
      {
        id: 'offer-line',
        item: { productId: offeredProductId },
        quantity: 1,
        catalogUnitPriceMinor: 10_000_000,
        unitPriceMinor: 10_000_000,
        lineTotalMinor: 10_000_000,
        negotiatedUnitPriceMinor: 9_800_000,
        negotiationStatus: 'pending' as const,
      },
    ],
  };
  const cleanedSnapshot = { ...baseSnapshot, version: 5, lines: [baseLine] };
  const { client, controller, publish } = makeColdStartController(
    persistedBody()
  );
  client.command
    .mockResolvedValueOnce({ cart: normalizedSnapshot })
    .mockResolvedValueOnce({ cart: cleanedSnapshot });

  await expect(controller.refresh()).rejects.toMatchObject({
    code: 'invalid_item',
  });

  expect(client.command).toHaveBeenCalledTimes(2);
  expect(client.command.mock.calls[1]?.[0]).toMatchObject({
    expectedVersion: 4,
    command: { type: 'remove', lineId: 'offer-line' },
  });
  expect(publish).toHaveBeenLastCalledWith(
    cleanedSnapshot,
    expect.objectContaining({
      items: [expect.objectContaining({ id: 'line-1' })],
    })
  );
});

it('adopts a verified exclusive Santa add recovered after cold-start restart', async () => {
  const acceptedSnapshot = {
    ...baseSnapshot,
    version: 4,
    lines: [
      baseLine,
      {
        id: 'offer-line',
        item: { productId: offeredProductId },
        quantity: 1,
        catalogUnitPriceMinor: 10_000_000,
        unitPriceMinor: 9_800_000,
        lineTotalMinor: 9_800_000,
        negotiatedUnitPriceMinor: 9_800_000,
        negotiationStatus: 'accepted' as const,
      },
    ],
  };
  const { client, controller, publish } = makeColdStartController(
    persistedBody()
  );
  client.command.mockResolvedValueOnce({ cart: acceptedSnapshot });
  client.read.mockResolvedValueOnce({ cart: acceptedSnapshot });

  await controller.refresh();

  expect(client.command).toHaveBeenCalledTimes(1);
  expect(publish).toHaveBeenLastCalledWith(
    acceptedSnapshot,
    expect.objectContaining({
      items: expect.arrayContaining([
        expect.objectContaining({ id: 'offer-line', negotiatedPrice: 98_000 }),
      ]),
    })
  );
});
