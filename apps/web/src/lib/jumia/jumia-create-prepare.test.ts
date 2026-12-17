import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  type JumiaCreateFinalize,
  type JumiaCreatePreparationSelection,
  makeJumiaCreatePreparation,
} from './jumia-create-prepare';
import { fixture, id, NOW } from './jumia-create-prepare.test-fixtures';

beforeEach(() => {
  vi.spyOn(Date, 'now').mockReturnValue(NOW);
});
afterEach(() => {
  vi.restoreAllMocks();
});

it('returns only the exact ordered canonical work after one committed finalization', async () => {
  const { selection, committed } = fixture();
  const { signal } = new AbortController();
  const before = structuredClone(selection);
  const finalize = vi.fn<JumiaCreateFinalize>(
    async (batch, proof, packs, passedSignal) => {
      expect([batch, proof, passedSignal]).toEqual([id(5), id(7), signal]);
      expect(Object.isFrozen(packs)).toBe(true);
      expect(packs.every(Object.isFrozen)).toBe(true);
      expect(packs).toStrictEqual([
        {
          attributeSetId: id(41),
          categoryCode: 123,
          businessClientCode: 'NG-RETAIL',
          wireBody: expect.any(String),
        },
        {
          attributeSetId: id(42),
          categoryCode: 456,
          businessClientCode: 'NG-RETAIL',
          wireBody: expect.any(String),
        },
      ]);
      expect(JSON.parse(packs[0].wireBody)).toMatchObject({
        shopId: id(4),
        products: [
          {
            sellerSku: 'SOURCE-1',
            parentSku: 'SOURCE-1',
            price: { currency: 'USD', value: 12 },
            businessClients: [
              {
                businessClientCode: 'NG-RETAIL',
                price: { currency: 'NGN', value: 300 },
              },
            ],
            images: [
              { url: 'https://images.example.test/switch.jpg', primary: true },
            ],
          },
        ],
      });
      return committed(packs);
    }
  );

  const result = await makeJumiaCreatePreparation(finalize)(selection, signal);

  expect(finalize).toHaveBeenCalledTimes(1);
  expect(
    result?.map((work) => [work.feedGroupId, work.products[0].sellerSku])
  ).toEqual([
    [id(50), 'SOURCE-1'],
    [id(51), 'SOURCE-2'],
  ]);
  expect(result?.[0]).toMatchObject({
    batchId: id(5),
    epochId: id(6),
    scope: selection.scope,
    requestFingerprint: 'd'.repeat(64),
    sourceDigest: 'e'.repeat(64),
    expiresAt: NOW + 5_000,
  });
  expect(Object.isFrozen(result)).toBe(true);
  expect(Object.isFrozen(result?.[0].scope)).toBe(true);
  expect(Object.isFrozen(result?.[0].products[0].price)).toBe(true);
  expect(selection).toEqual(before);
});

it.each([
  [
    'merchant',
    (f) => {
      f.inputs[0].merchantId = id(65);
    },
  ],
  [
    'shop',
    (f) => {
      f.inputs[0].destination.shopId = id(65);
    },
  ],
  [
    'business client',
    (f) => {
      f.inputs[0].destination.businessClientCode = 'ng-retail';
    },
  ],
  [
    'currency',
    (f) => {
      f.inputs[0].destination.localCurrency = 'USD';
    },
  ],
  [
    'selection substituted by batch ID',
    (f) => {
      for (const input of f.inputs) input.selectionId = f.batchId;
    },
  ],
  [
    'mixed selection identity',
    (f) => {
      f.inputs[0].selectionId = id(65);
    },
  ],
  [
    'mixed source category identity',
    (f) => {
      f.inputs[0].sourceCategoryId = id(65);
    },
  ],
  [
    'duplicate source product',
    (f) => {
      f.inputs[0].source.product.id = f.inputs[1].source.product.id;
    },
  ],
  [
    'duplicate seller SKU',
    (f) => {
      f.inputs[0].source.product.sku = f.inputs[1].source.product.sku;
    },
  ],
  [
    'missing source version',
    (f) => {
      f.inputs[0].sourceVersion = '';
    },
  ],
  [
    'local digest substituted for source version',
    (f) => {
      f.inputs[0].sourceVersion = `jumia-preflight-v1:${f.sourceDigest}`;
    },
  ],
  [
    'missing metadata',
    (f) => {
      f.inputs[0].mapping.category.availableForDestination = false;
    },
  ],
  [
    'conflicting attribute sets for identical category',
    (f) => {
      f.inputs[0].mapping.category.code = f.inputs[1].mapping.category.code;
    },
  ],
  [
    'unproven image',
    (f) => {
      f.inputs[0].evidence.images = {};
    },
  ],
  [
    'missing global price',
    (f) => {
      f.inputs[0].evidence.globalPrice = null;
    },
  ],
  [
    'missing weight unit',
    (f) => {
      f.inputs[0].source.product.weightUnit = null;
    },
  ],
  [
    'incompatible SKU wire bytes',
    (f) => {
      f.inputs[0].source.product.sku = 'é'.repeat(257);
    },
  ],
] satisfies [
  string,
  (selection: JumiaCreatePreparationSelection) => void,
][])('refuses the entire selection before finalization with %s', async (_case, change) => {
  const { selection } = fixture();
  const finalize = vi.fn(async () => null);
  change(selection);
  expect(
    await makeJumiaCreatePreparation(finalize)(
      selection,
      new AbortController().signal
    )
  ).toBeNull();
  expect(finalize).not.toHaveBeenCalled();
});

it('does not retain mutable selection aliases across finalization', async () => {
  const { selection, committed } = fixture();
  const prepare = makeJumiaCreatePreparation(async (_batch, _proof, packs) => {
    const receipt = committed(packs);
    selection.inputs[1].source.product.sku = 'UNACCEPTED';
    selection.batchId = id(72);
    return receipt;
  });

  const work = await prepare(selection, new AbortController().signal);

  expect(work?.[0].batchId).toBe(id(5));
  expect(work?.[0].products[0].sellerSku).toBe('SOURCE-1');
});

it('does not emit work after finalization if cancellation or expiry wins', async () => {
  const { selection, committed } = fixture();
  const controller = new AbortController();
  const cancel = makeJumiaCreatePreparation(async (_batch, _proof, packs) => {
    controller.abort();
    return committed(packs);
  });
  const expire = makeJumiaCreatePreparation(async (_batch, _proof, packs) => {
    vi.mocked(Date.now).mockReturnValue(NOW + 5_000);
    return committed(packs);
  });

  expect(await cancel(selection, controller.signal)).toBeNull();
  expect(await expire(selection, new AbortController().signal)).toBeNull();
});

it('fails closed on a throw or on cancellation before entry', async () => {
  const { selection } = fixture();
  const controller = new AbortController();
  const finalize = vi.fn(async () => {
    throw new Error('Synthetic lost commit acknowledgment');
  });
  const prepare = makeJumiaCreatePreparation(finalize);
  controller.abort();

  expect(await prepare(selection, controller.signal)).toBeNull();
  expect(finalize).not.toHaveBeenCalled();
  expect(await prepare(selection, new AbortController().signal)).toBeNull();
  expect(finalize).toHaveBeenCalledTimes(1);
});
