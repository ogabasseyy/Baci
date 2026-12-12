import type { CartItem } from '@/stores/cart-store.types';
import { createNativeCartController } from './controller';
import { NativeCartError } from './shared-cart-client';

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

function makeColdStartController(
  initialPending: { actor: string; operationId: string; body: unknown } | null
) {
  let pending = initialPending;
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
    replace: jest.fn(
      async (_m: string, expectedOpId: string, req: typeof pending) => {
        if (pending?.operationId !== expectedOpId)
          throw new Error('Unresolved cart request');
        pending = req;
      }
    ),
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

function persistedBody(expiresAt = '2099-01-01T00:00:00.000Z') {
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
      expiresAt,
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
  const { client, controller, publish } = makeColdStartController({
    actor: 'guest',
    operationId: 'cold-santa-add',
    body: persistedBody(),
  });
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
        isSantaOffer: true,
      },
    ],
  };
  const { client, controller, publish } = makeColdStartController({
    actor: 'guest',
    operationId: 'cold-santa-add',
    body: persistedBody(),
  });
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

it('re-fences a persisted santaCleanup remove receipt when refresh recovery hits an unrelated version_conflict', async () => {
  const rejectedLine = {
    id: 'offer-line',
    item: { productId: offeredProductId },
    quantity: 1,
    catalogUnitPriceMinor: 10_000_000,
    unitPriceMinor: 10_000_000,
    lineTotalMinor: 10_000_000,
    negotiatedUnitPriceMinor: 9_800_000,
    negotiationStatus: 'pending' as const,
  };
  const unrelatedV5 = { ...baseLine, quantity: 2 };
  const conflictedSnapshot = {
    ...baseSnapshot,
    version: 5,
    lines: [unrelatedV5, rejectedLine],
  };
  const cleanedSnapshot = {
    ...baseSnapshot,
    version: 6,
    lines: [unrelatedV5],
  };
  const stagedRemoveBody = {
    kind: 'command' as const,
    cartId,
    input: {
      operationId: 'staged-remove-v4',
      expectedVersion: 4,
      command: { type: 'remove' as const, lineId: 'offer-line' },
    },
    santaCleanup: {
      merchantId: merchant,
      currency: 'NGN',
      line: rejectedLine,
    },
  };
  const { client, controller, publish } = makeColdStartController({
    actor: 'guest',
    operationId: 'staged-remove-v4',
    body: stagedRemoveBody,
  });
  client.command
    .mockRejectedValueOnce(new NativeCartError('version_conflict'))
    .mockResolvedValueOnce({ cart: cleanedSnapshot });
  client.read
    .mockResolvedValueOnce({ cart: conflictedSnapshot })
    .mockResolvedValueOnce({ cart: cleanedSnapshot });

  await controller.refresh();

  expect(client.command).toHaveBeenCalledTimes(2);
  expect(client.command.mock.calls[1]?.[0]).toMatchObject({
    expectedVersion: 5,
    command: { type: 'remove', lineId: 'offer-line' },
  });
  expect(publish).toHaveBeenLastCalledWith(
    cleanedSnapshot,
    expect.objectContaining({
      items: [expect.objectContaining({ id: 'line-1', quantity: 2 })],
    })
  );
});

it('finishes cleanly on refresh if a conflicted santaCleanup line was already removed on another device', async () => {
  const rejectedLine = {
    id: 'offer-line',
    item: { productId: offeredProductId },
    quantity: 1,
    catalogUnitPriceMinor: 10_000_000,
    unitPriceMinor: 10_000_000,
    lineTotalMinor: 10_000_000,
    negotiatedUnitPriceMinor: 9_800_000,
    negotiationStatus: 'pending' as const,
  };
  const alreadyCleaned = {
    ...baseSnapshot,
    version: 5,
    lines: [{ ...baseLine, quantity: 3 }],
  };
  const stagedRemoveBody = {
    kind: 'command' as const,
    cartId,
    input: {
      operationId: 'staged-remove-v4',
      expectedVersion: 4,
      command: { type: 'remove' as const, lineId: 'offer-line' },
    },
    santaCleanup: {
      merchantId: merchant,
      currency: 'NGN',
      line: rejectedLine,
    },
  };
  const { client, controller, publish } = makeColdStartController({
    actor: 'guest',
    operationId: 'staged-remove-v4',
    body: stagedRemoveBody,
  });
  client.command.mockRejectedValueOnce(new NativeCartError('version_conflict'));
  client.read.mockResolvedValue({ cart: alreadyCleaned });

  await controller.refresh();

  expect(client.command).toHaveBeenCalledTimes(1);
  expect(publish).toHaveBeenLastCalledWith(
    alreadyCleaned,
    expect.objectContaining({
      items: [expect.objectContaining({ id: 'line-1', quantity: 3 })],
    })
  );
});

it('retains retryable cleanup across >3 conflicts during exclusive add and settles cleanly', async () => {
  const rejectedLine = {
    id: 'offer-line',
    item: { productId: offeredProductId },
    quantity: 1,
    catalogUnitPriceMinor: 10_000_000,
    unitPriceMinor: 10_000_000,
    lineTotalMinor: 10_000_000,
    negotiatedUnitPriceMinor: 9_800_000,
    negotiationStatus: 'pending' as const,
  };
  const normalizedV4 = {
    ...baseSnapshot,
    version: 4,
    lines: [baseLine, rejectedLine],
  };
  const conflictVersions = [5, 6, 7, 8].map((version, index) => ({
    ...baseSnapshot,
    version,
    lines: [{ ...baseLine, quantity: index + 2 }, rejectedLine],
  }));
  const cleanedV9 = {
    ...baseSnapshot,
    version: 9,
    lines: [{ ...baseLine, quantity: 5 }],
  };
  const conflict = new NativeCartError('version_conflict');
  const { client, controller, publish } = makeColdStartController(null);
  client.read
    .mockResolvedValueOnce({ cart: baseSnapshot })
    .mockResolvedValueOnce({ cart: conflictVersions[0] })
    .mockResolvedValueOnce({ cart: conflictVersions[1] })
    .mockResolvedValueOnce({ cart: conflictVersions[2] })
    .mockResolvedValueOnce({ cart: conflictVersions[3] })
    .mockResolvedValueOnce({ cart: cleanedV9 });
  client.command
    .mockResolvedValueOnce({ cart: normalizedV4 })
    .mockRejectedValueOnce(conflict)
    .mockRejectedValueOnce(conflict)
    .mockRejectedValueOnce(conflict)
    .mockRejectedValueOnce(conflict)
    .mockResolvedValueOnce({ cart: cleanedV9 });

  await controller.refresh();
  await expect(
    controller.write({
      type: 'add',
      exclusiveOffer: {
        currency: 'NGN',
        expiresAt: new Date(Date.now() + 60_000).toISOString(),
      },
      item: {
        product_id: offeredProductId,
        slug: 'phone',
        name: 'Phone',
        price: 100_000,
        quantity: 1,
        negotiatedPrice: 98_000,
        negotiationStatus: 'accepted',
      },
    })
  ).rejects.toMatchObject({ code: 'version_conflict' });

  expect(client.command).toHaveBeenCalledTimes(6);
  expect(client.command.mock.calls[5]?.[0]).toMatchObject({
    expectedVersion: 8,
    command: { type: 'remove', lineId: 'offer-line' },
  });
  expect(publish).toHaveBeenLastCalledWith(
    cleanedV9,
    expect.objectContaining({
      items: [expect.objectContaining({ id: 'line-1', quantity: 5 })],
    })
  );
});

it('rejects an uncommitted expired exclusive Santa add on cold-start without transmitting', async () => {
  const { client, controller, publish, receipts } = makeColdStartController({
    actor: 'guest',
    operationId: 'cold-santa-add',
    body: persistedBody('2020-01-01T00:00:00.000Z'),
  });
  client.read.mockResolvedValueOnce({ cart: baseSnapshot });

  await expect(controller.refresh()).rejects.toMatchObject({
    code: 'invalid_item',
  });

  expect(client.command).not.toHaveBeenCalled();
  expect(receipts.clear).toHaveBeenCalledWith(merchant, 'cold-santa-add');
  expect(publish).toHaveBeenLastCalledWith(
    baseSnapshot,
    expect.objectContaining({
      items: [expect.objectContaining({ id: 'line-1' })],
    })
  );
});

it.each([
  { version: 4, santaOperationId: 'another-client', amount: 9_700_000 },
  { version: 5, santaOperationId: 'another-client', amount: 9_800_000 },
  { version: 5, santaOperationId: undefined, amount: 9_700_000 },
])('preserves a fresh same-product Santa offer without proof of the expired add (%j)', async ({
  version,
  santaOperationId,
  amount,
}) => {
  const freshCart = {
    ...baseSnapshot,
    version,
    lines: [
      baseLine,
      {
        id: 'another-santa-line',
        item: { productId: offeredProductId },
        quantity: 1,
        isSantaOffer: true,
        santaOperationId,
        catalogUnitPriceMinor: 10_000_000,
        unitPriceMinor: amount,
        lineTotalMinor: amount,
        negotiatedUnitPriceMinor: amount,
        negotiationStatus: 'accepted' as const,
      },
    ],
  };
  const { client, controller, publish, receipts } = makeColdStartController({
    actor: 'guest',
    operationId: 'cold-santa-add',
    body: persistedBody('2020-01-01T00:00:00.000Z'),
  });
  client.read.mockResolvedValueOnce({ cart: freshCart });
  await expect(controller.refresh()).rejects.toMatchObject({
    code: 'invalid_item',
  });
  expect(client.command).not.toHaveBeenCalled();
  expect(receipts.clear).toHaveBeenCalledWith(merchant, 'cold-santa-add');
  expect(receipts.replace).not.toHaveBeenCalled();
  expect(publish).toHaveBeenLastCalledWith(
    freshCart,
    expect.objectContaining({
      items: expect.arrayContaining([
        expect.objectContaining({
          id: 'another-santa-line',
          negotiatedPrice: amount / 100,
        }),
      ]),
    })
  );
});

it('adopts a pre-committed verified exclusive Santa add even if the add window expired before restart', async () => {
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
        isSantaOffer: true,
        santaOperationId: 'cold-santa-add',
      },
    ],
  };
  const { client, controller, publish, receipts } = makeColdStartController({
    actor: 'guest',
    operationId: 'cold-santa-add',
    body: persistedBody('2020-01-01T00:00:00.000Z'),
  });
  client.read.mockResolvedValueOnce({ cart: acceptedSnapshot });

  await controller.refresh();

  expect(client.command).not.toHaveBeenCalled();
  expect(receipts.clear).toHaveBeenCalledWith(merchant, 'cold-santa-add');
  expect(publish).toHaveBeenLastCalledWith(
    acceptedSnapshot,
    expect.objectContaining({
      items: expect.arrayContaining([
        expect.objectContaining({ id: 'offer-line', negotiatedPrice: 98_000 }),
      ]),
    })
  );
});

it('removes a pre-committed normalized Santa line without re-sending add when expired', async () => {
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
        isSantaOffer: true,
        santaOperationId: 'cold-santa-add',
      },
    ],
  };
  const cleanedSnapshot = { ...baseSnapshot, version: 5, lines: [baseLine] };
  const { client, controller, publish } = makeColdStartController({
    actor: 'guest',
    operationId: 'cold-santa-add',
    body: persistedBody('2020-01-01T00:00:00.000Z'),
  });
  client.read.mockResolvedValueOnce({ cart: normalizedSnapshot });
  client.command.mockResolvedValueOnce({ cart: cleanedSnapshot });

  await expect(controller.refresh()).rejects.toMatchObject({
    code: 'invalid_item',
  });

  expect(client.command).toHaveBeenCalledTimes(1);
  expect(client.command.mock.calls[0]?.[0]).toMatchObject({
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

it('retains an expired recovery receipt across a transient read failure and cleans up on retry', async () => {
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
        isSantaOffer: true,
        santaOperationId: 'cold-santa-add',
      },
    ],
  };
  const cleanedSnapshot = { ...baseSnapshot, version: 5, lines: [baseLine] };
  const { client, controller, publish, receipts } = makeColdStartController({
    actor: 'guest',
    operationId: 'cold-santa-add',
    body: persistedBody('2020-01-01T00:00:00.000Z'),
  });
  client.read
    .mockRejectedValueOnce(new NativeCartError('temporarily_unavailable'))
    .mockResolvedValueOnce({ cart: normalizedSnapshot });
  client.command.mockResolvedValueOnce({ cart: cleanedSnapshot });

  await expect(controller.refresh()).rejects.toMatchObject({
    code: 'temporarily_unavailable',
  });
  expect(receipts.clear).not.toHaveBeenCalled();

  await expect(controller.refresh()).rejects.toMatchObject({
    code: 'invalid_item',
  });
  expect(client.command).toHaveBeenCalledTimes(1);
  expect(client.command.mock.calls[0]?.[0]).toMatchObject({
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

it('removes an expired pre-committed normalized Santa line even after another device advanced version to n+2', async () => {
  const otherLine = {
    id: 'other-line',
    item: { productId: '55555555-5555-4555-8555-555555555555' },
    quantity: 1,
    catalogUnitPriceMinor: 100_000,
    unitPriceMinor: 100_000,
    lineTotalMinor: 100_000,
  };
  const advancedNormalized = {
    ...baseSnapshot,
    version: 5,
    lines: [
      baseLine,
      otherLine,
      {
        id: 'offer-line',
        item: { productId: offeredProductId },
        quantity: 1,
        catalogUnitPriceMinor: 10_000_000,
        unitPriceMinor: 10_000_000,
        lineTotalMinor: 10_000_000,
        negotiatedUnitPriceMinor: 9_800_000,
        negotiationStatus: 'pending' as const,
        isSantaOffer: true,
        santaOperationId: 'cold-santa-add',
      },
    ],
  };
  const cleanedSnapshot = {
    ...baseSnapshot,
    version: 6,
    lines: [baseLine, otherLine],
  };
  const { client, controller, publish } = makeColdStartController({
    actor: 'guest',
    operationId: 'cold-santa-add',
    body: persistedBody('2020-01-01T00:00:00.000Z'),
  });
  client.read.mockResolvedValueOnce({ cart: advancedNormalized });
  client.command.mockResolvedValueOnce({ cart: cleanedSnapshot });

  await expect(controller.refresh()).rejects.toMatchObject({
    code: 'invalid_item',
  });

  expect(client.command).toHaveBeenCalledTimes(1);
  expect(client.command.mock.calls[0]?.[0]).toMatchObject({
    expectedVersion: 5,
    command: { type: 'remove', lineId: 'offer-line' },
  });
  expect(publish).toHaveBeenLastCalledWith(
    cleanedSnapshot,
    expect.objectContaining({
      items: [
        expect.objectContaining({ id: 'line-1' }),
        expect.objectContaining({ id: 'other-line' }),
      ],
    })
  );
});

it('recovers and cleans up an acknowledged exclusive Santa add that crashed before client offer validation', async () => {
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
        isSantaOffer: true,
        santaOperationId: 'cold-santa-add',
      },
    ],
  };
  const cleanedSnapshot = { ...baseSnapshot, version: 5, lines: [baseLine] };
  const { client, controller, publish, receipts } = makeColdStartController({
    actor: 'guest',
    operationId: 'cold-santa-add',
    body: persistedBody(),
  });
  client.command
    .mockResolvedValueOnce({ cart: normalizedSnapshot })
    .mockResolvedValueOnce({ cart: cleanedSnapshot });

  await expect(controller.refresh()).rejects.toMatchObject({
    code: 'invalid_item',
  });

  expect(receipts.replace).toHaveBeenCalledWith(
    merchant,
    'cold-santa-add',
    expect.objectContaining({ operationId: 'next-op-1' })
  );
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

it('retains a recently expired cold-start receipt across pre-send version during grace window and cleans up a late commit', async () => {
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
        isSantaOffer: true,
        santaOperationId: 'cold-santa-add',
      },
    ],
  };
  const cleanedSnapshot = { ...baseSnapshot, version: 5, lines: [baseLine] };
  const { client, controller, publish, receipts } = makeColdStartController({
    actor: 'guest',
    operationId: 'cold-santa-add',
    body: persistedBody(new Date(Date.now() - 5_000).toISOString()),
  });
  client.read
    .mockResolvedValueOnce({ cart: baseSnapshot })
    .mockResolvedValueOnce({ cart: normalizedSnapshot });
  client.command.mockResolvedValueOnce({ cart: cleanedSnapshot });

  await expect(controller.refresh()).rejects.toMatchObject({
    code: 'temporarily_unavailable',
  });
  expect(receipts.clear).not.toHaveBeenCalled();
  expect(client.command).not.toHaveBeenCalled();

  await expect(controller.refresh()).rejects.toMatchObject({
    code: 'invalid_item',
  });
  expect(receipts.replace).toHaveBeenCalledWith(
    merchant,
    'cold-santa-add',
    expect.objectContaining({ operationId: 'next-op-1' })
  );
  expect(client.command).toHaveBeenCalledTimes(1);
  expect(client.command.mock.calls[0]?.[0]).toMatchObject({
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

it('does not delete an ordinary non-Santa negotiated line at the same price during expired cold-start recovery', async () => {
  const ordinaryOtherClientCart = {
    ...baseSnapshot,
    version: 5,
    lines: [
      baseLine,
      { id: 'other-line', item: { productId: 'other-product' }, quantity: 1 },
      {
        id: 'ordinary-negotiated-line',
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
  const { client, controller, publish, receipts } = makeColdStartController({
    actor: 'guest',
    operationId: 'cold-santa-add',
    body: persistedBody('2020-01-01T00:00:00.000Z'),
  });
  client.read.mockResolvedValueOnce({ cart: ordinaryOtherClientCart });

  await expect(controller.refresh()).rejects.toMatchObject({
    code: 'invalid_item',
  });

  expect(receipts.clear).toHaveBeenCalledWith(merchant, 'cold-santa-add');
  expect(client.command).not.toHaveBeenCalled();
  expect(publish).toHaveBeenLastCalledWith(
    ordinaryOtherClientCart,
    expect.objectContaining({
      items: expect.arrayContaining([
        expect.objectContaining({
          id: 'ordinary-negotiated-line',
          negotiatedPrice: 98_000,
        }),
      ]),
    })
  );
});

it('retains santaCleanup in SecureStore across version_conflict and transient read failure until refresh completes cleanup', async () => {
  const rejectedLine = {
    id: 'offer-line',
    item: { productId: offeredProductId },
    quantity: 1,
    catalogUnitPriceMinor: 10_000_000,
    unitPriceMinor: 10_000_000,
    lineTotalMinor: 10_000_000,
    negotiatedUnitPriceMinor: 9_800_000,
    negotiationStatus: 'pending' as const,
    isSantaOffer: true,
  };
  const normalizedV4 = {
    ...baseSnapshot,
    version: 4,
    lines: [baseLine, rejectedLine],
  };
  const advancedV5 = {
    ...baseSnapshot,
    version: 5,
    lines: [{ ...baseLine, quantity: 2 }, rejectedLine],
  };
  const cleanedV6 = {
    ...baseSnapshot,
    version: 6,
    lines: [{ ...baseLine, quantity: 2 }],
  };
  const { client, controller, publish, receipts } =
    makeColdStartController(null);
  client.read
    .mockResolvedValueOnce({ cart: baseSnapshot })
    .mockRejectedValueOnce(new NativeCartError('temporarily_unavailable'))
    .mockRejectedValueOnce(new NativeCartError('temporarily_unavailable'))
    .mockResolvedValueOnce({ cart: advancedV5 })
    .mockResolvedValueOnce({ cart: cleanedV6 });
  client.command
    .mockResolvedValueOnce({ cart: normalizedV4 })
    .mockRejectedValueOnce(new NativeCartError('version_conflict'))
    .mockRejectedValueOnce(new NativeCartError('version_conflict'))
    .mockRejectedValueOnce(new NativeCartError('version_conflict'))
    .mockResolvedValueOnce({ cart: cleanedV6 });

  await controller.refresh();
  await expect(
    controller.write({
      type: 'add',
      exclusiveOffer: {
        currency: 'NGN',
        expiresAt: new Date(Date.now() + 60_000).toISOString(),
      },
      item: {
        product_id: offeredProductId,
        slug: 'phone',
        name: 'Phone',
        price: 100_000,
        quantity: 1,
        negotiatedPrice: 98_000,
        negotiationStatus: 'accepted',
      },
    })
  ).rejects.toMatchObject({ code: 'temporarily_unavailable' });

  const retained = await receipts.read();
  expect(retained).toMatchObject({
    operationId: 'next-op-2',
    body: expect.objectContaining({
      santaCleanup: expect.objectContaining({
        merchantId: merchant,
        currency: 'NGN',
      }),
    }),
  });
  expect(receipts.clear).not.toHaveBeenCalledWith(merchant, 'next-op-2');

  await controller.refresh();
  expect(receipts.replace).toHaveBeenLastCalledWith(
    merchant,
    'next-op-2',
    expect.objectContaining({ operationId: 'next-op-3' })
  );
  expect(receipts.clear).toHaveBeenCalledWith(merchant, 'next-op-3');
  expect(await receipts.read()).toBeNull();
  expect(publish).toHaveBeenLastCalledWith(
    cleanedV6,
    expect.objectContaining({
      items: [expect.objectContaining({ id: 'line-1', quantity: 2 })],
    })
  );
});

it('clears retained santaCleanup without deleting when advancing cart after version_conflict + read outage already edited the Santa line', async () => {
  const rejectedLine = {
    id: 'offer-line',
    item: { productId: offeredProductId },
    quantity: 1,
    catalogUnitPriceMinor: 10_000_000,
    unitPriceMinor: 10_000_000,
    lineTotalMinor: 10_000_000,
    negotiatedUnitPriceMinor: 9_800_000,
    negotiationStatus: 'pending' as const,
    isSantaOffer: true,
  };
  const normalizedV4 = {
    ...baseSnapshot,
    version: 4,
    lines: [baseLine, rejectedLine],
  };
  const editedV5 = {
    ...baseSnapshot,
    version: 5,
    lines: [
      baseLine,
      { ...rejectedLine, quantity: 2, lineTotalMinor: 20_000_000 },
    ],
  };
  const { client, controller, publish, receipts } =
    makeColdStartController(null);
  client.read
    .mockResolvedValueOnce({ cart: baseSnapshot })
    .mockRejectedValueOnce(new NativeCartError('temporarily_unavailable'))
    .mockRejectedValueOnce(new NativeCartError('temporarily_unavailable'))
    .mockResolvedValueOnce({ cart: editedV5 })
    .mockResolvedValueOnce({ cart: editedV5 });
  client.command
    .mockResolvedValueOnce({ cart: normalizedV4 })
    .mockRejectedValueOnce(new NativeCartError('version_conflict'))
    .mockRejectedValueOnce(new NativeCartError('version_conflict'))
    .mockRejectedValueOnce(new NativeCartError('version_conflict'));

  await controller.refresh();
  await expect(
    controller.write({
      type: 'add',
      exclusiveOffer: {
        currency: 'NGN',
        expiresAt: new Date(Date.now() + 60_000).toISOString(),
      },
      item: {
        product_id: offeredProductId,
        slug: 'phone',
        name: 'Phone',
        price: 100_000,
        quantity: 1,
        negotiatedPrice: 98_000,
        negotiationStatus: 'accepted',
      },
    })
  ).rejects.toMatchObject({ code: 'temporarily_unavailable' });

  expect(await receipts.read()).toMatchObject({ operationId: 'next-op-2' });

  await controller.refresh();
  expect(client.command).toHaveBeenCalledTimes(4);
  expect(receipts.clear).toHaveBeenCalledWith(merchant, 'next-op-2');
  expect(await receipts.read()).toBeNull();
  expect(publish).toHaveBeenLastCalledWith(
    editedV5,
    expect.objectContaining({
      items: expect.arrayContaining([
        expect.objectContaining({ id: 'offer-line', quantity: 2 }),
      ]),
    })
  );
});
