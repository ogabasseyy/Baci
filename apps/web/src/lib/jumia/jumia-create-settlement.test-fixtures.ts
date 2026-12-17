import { isDeepStrictEqual } from 'node:util';
import { retrievedProduct } from '@/schemas/jumia/catalog-products.test-fixtures';
import {
  initialJumiaCreateCheckpoint,
  type JumiaCreateCheckpoint,
  type JumiaCreateSettlementPorts,
  type JumiaCreateSettlementRead,
  type JumiaCreateSettlementReading,
  type JumiaCreateSettlementWork,
  reconcileJumiaCreateStep,
} from './jumia-create-settlement';

export const id = (n: number) =>
  `12345678-1111-4111-8111-${String(n).padStart(12, '0')}`;

export type Reading = JumiaCreateSettlementReading;

export function work(): JumiaCreateSettlementWork {
  return {
    scope: {
      merchantId: id(1),
      integrationId: id(2),
      authorizationId: id(3),
      grantRevision: '7',
      environment: 'staging',
      shopId: id(4),
      businessClientCode: 'jumia-ng',
      countryCode: 'NG',
      localCurrency: 'NGN',
    },
    batchId: id(5),
    epochId: id(6),
    feedGroupId: id(7),
    attemptId: id(8),
    feedId: id(11),
    generation: '1',
    expiresAt: Date.now() + 20_000,
    checkpoint: initialJumiaCreateCheckpoint(),
    items: [
      {
        itemId: id(21),
        sellerSku: ' SKU/+&=? Exact ',
        parentSku: retrievedProduct.parentSku,
        variation: '1',
      },
      {
        itemId: id(22),
        sellerSku: 'S-2',
        parentSku: retrievedProduct.parentSku,
        variation: '2',
      },
    ],
  };
}

export function feed(
  statuses: string[],
  override: Record<string, unknown> = {},
  secondItemOverride: Record<string, unknown> = {},
  firstProductSid?: string
): Reading {
  return {
    status: 200,
    complete: true,
    hasContentRange: false,
    body: {
      feedSid: id(11),
      feedType: 'ProductCreate',
      feedSource: 'API',
      status: 'COMPLETED',
      total: statuses.length,
      completed: statuses.filter((status) => status === 'COMPLETED').length,
      failed: statuses.filter((status) => status === 'FAILED').length,
      createdBy: {
        sid: id(3),
        name: 'Synthetic seller',
        email: 'seller@example.test',
      },
      feedItems: statuses.map((status, index) => ({
        sellerSKU: work().items[index]?.sellerSku,
        status,
        createdAt: '2025-12-01T18:00:00Z',
        updatedAt: '2025-12-01T18:00:00Z',
        ...(index === 0 && firstProductSid
          ? { productSid: firstProductSid }
          : {}),
        ...(index === 1 ? secondItemOverride : {}),
      })),
      ...override,
    },
  };
}

type CatalogOptions = {
  match?: boolean;
  second?: boolean;
  productId?: string;
  variationId?: string;
  token?: string;
  lastPage?: boolean;
  wrongShop?: boolean;
  wrongCountry?: boolean;
  wrongClient?: boolean;
  duplicateClient?: boolean;
  deletedClient?: boolean;
  wrongParent?: boolean;
  wrongVariation?: boolean;
  variationText?: string;
  unrelatedSku?: string;
  additionalVariations?: number;
  additionalVariationOffset?: number;
  malformed?: boolean;
};

export function catalog(options: CatalogOptions = {}): Reading {
  const item = work().items[options.second ? 1 : 0];
  const variation = retrievedProduct.variations[0];
  const client = {
    ...variation.businessClients[0],
    code: options.wrongClient ? 'other-ng' : 'jumia-ng',
    countryCode: options.wrongCountry ? 'GH' : 'NG',
    status: options.deletedClient ? 'DELETED' : 'ACTIVE',
  };
  const product = {
    ...retrievedProduct,
    id: options.malformed ? 'not-a-uuid' : (options.productId ?? id(9)),
    shop: { id: options.wrongShop ? id(19) : id(4) },
    parentSku: options.wrongParent ? 'another-family' : item.parentSku,
    variations: [
      {
        ...variation,
        id: options.variationId ?? id(10),
        sellerSku: options.unrelatedSku ?? item.sellerSku,
        variation: options.wrongVariation
          ? 'wrong'
          : (options.variationText ?? item.variation),
        businessClients: options.duplicateClient ? [client, client] : [client],
      },
      ...Array.from(
        { length: options.additionalVariations ?? 0 },
        (_, index) => ({
          ...variation,
          id: id(100 + (options.additionalVariationOffset ?? 0) + index),
          sellerSku: `unrelated-${index}`,
        })
      ),
    ],
  };
  return {
    status: 200,
    complete: true,
    hasContentRange: false,
    body: {
      products:
        options.match || options.malformed || options.unrelatedSku
          ? [product]
          : [],
      nextToken: options.token ?? null,
      isLastPage: options.lastPage ?? options.token === undefined,
    },
  };
}

type Stored = Omit<JumiaCreateSettlementWork, 'feedId'> & {
  feedId: string | null;
};

export function fixture(original: Stored, responses: Reading[]) {
  let state = structuredClone(original);
  const events: string[] = [];
  const reads: JumiaCreateSettlementRead[] = [];
  const f = {
    events,
    gets: () => reads,
    checkpoint: () => structuredClone(state.checkpoint),
    loseReserveAck: false,
    loseSaveAck: false,
    denyQuota: false,
    step: () => reconcileJumiaCreateStep(ports, new AbortController().signal),
    setGeneration: (generation: string) => {
      state = { ...state, generation };
    },
    get ports() {
      return ports;
    },
  };
  const same = (expected: JumiaCreateSettlementWork) =>
    isDeepStrictEqual(expected, state);
  const ports: JumiaCreateSettlementPorts = {
    load() {
      return Promise.resolve(structuredClone(state));
    },
    reserveRead(expected, read) {
      events.push('reserve');
      const { checkpoint } = expected;
      if (checkpoint.stage === 'finished' || f.denyQuota || !same(expected))
        return Promise.resolve(null);
      const reserved = {
        ...expected,
        checkpoint: {
          ...checkpoint,
          revision: checkpoint.revision + 1,
          spent: checkpoint.spent + 1,
        },
      };
      state = structuredClone(reserved);
      if (f.loseReserveAck)
        return Promise.reject(new Error('reserve acknowledgment lost'));
      let used = false;
      return Promise.resolve({
        frame: { work: structuredClone(reserved), read },
        consume: () => {
          if (used || !same(reserved)) return false;
          used = true;
          events.push('consume');
          return true;
        },
      });
    },
    readOnce({ read }) {
      events.push('GET');
      reads.push(read);
      const reply = responses.shift();
      return reply
        ? Promise.resolve(reply)
        : Promise.reject(new Error('no synthetic reply'));
    },
    save(expected, checkpoint: JumiaCreateCheckpoint, _signal, evidence) {
      events.push('save');
      if (
        !same(expected) ||
        checkpoint.revision !== state.checkpoint.revision + 1
      )
        return Promise.resolve(null);
      if (!evidence && checkpoint.stage !== 'feed') {
        const previous = expected.checkpoint;
        if (
          checkpoint.rows.some((row, index) => {
            if (row.kind === 'unresolved') return false;
            const prior =
              previous.stage === 'feed' ? undefined : previous.rows[index];
            if (row.kind === 'created')
              return (
                prior?.kind !== 'matched' ||
                prior.itemId !== row.itemId ||
                prior.sellerSku !== row.sellerSku ||
                prior.productId !== row.productId ||
                prior.variationId !== row.variationId
              );
            return !isDeepStrictEqual(row, prior);
          })
        )
          return Promise.resolve(null);
      }
      state = structuredClone({ ...expected, checkpoint });
      if (f.loseSaveAck)
        return Promise.reject(new Error('save acknowledgment lost'));
      const { attemptId, feedId, generation } = expected;
      return Promise.resolve({
        attemptId,
        feedId,
        generation,
        revision: checkpoint.revision,
      });
    },
  };
  return f;
}
