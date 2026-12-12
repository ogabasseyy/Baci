import 'server-only';
import { Buffer } from 'node:buffer';
import { createRetainedJumiaWebQuotaPacer } from './create-retained-jumia-web-quota-pacer';
import {
  discardJumiaPreflightBody,
  readBoundedJumiaPreflightJson,
} from './jumia-preflight-bounded-json';
import {
  createJumiaRetainedTransport,
  JumiaRetainedTransportError,
  type JumiaRetainedTransportPorts,
} from './jumia-retained-transport';
import { JUMIA_MAX_WIRE_BODY_BYTES } from './jumia-wire-limits';

// Exact subsets of the transport's existing method/path/query contracts.
// Dynamic paths must ALSO pass its single safe segment validation.
const operations = {
  categories: ['GET /catalog/categories'],
  brands: ['GET /catalog/brands'],
  'attribute-set': ['GET /catalog/attribute-sets/:id'],
  'product-preflight': [
    'GET /shops',
    'GET /catalog/categories',
    'GET /catalog/brands',
    'GET /catalog/attribute-sets/:id',
  ],
  'product-import': ['GET /shops', 'GET /catalog/products'],
  'product-export': ['GET /shops', 'POST /feeds/products/create'],
  'product-feed-status': ['GET /feeds/:id'],
  'product-stock': [
    'GET /feeds/:id',
    'GET /shops',
    'POST /feeds/products/stock',
  ],
  'product-update': [
    'GET /shops',
    'POST /feeds/products/status',
    'POST /feeds/products/price',
  ],
  'manual-orders': ['GET /orders', 'GET /orders/items'],
  'order-items': ['GET /orders/items'],
  actions: [
    'GET /orders/items',
    'GET /orders/shipment-providers',
    'POST /v2/orders/pack',
    'POST /orders/ready-to-ship',
    'PUT /orders/cancel',
    'POST /orders/print-labels',
  ],
  'consignment-stock': ['GET /consignment-stock'],
  'consignment-create': ['POST /consignment-order'],
  'consignment-update': ['PATCH /consignment-order/:id'],
} satisfies Record<string, string[]>;

export type RetainedJumiaWebScope = keyof typeof operations;
export type RetainedJumiaWebOptions = Readonly<{
  scope: RetainedJumiaWebScope;
  environment: string | undefined;
  signal: AbortSignal;
  reserve: (input: {
    signal: AbortSignal;
    deadline: number;
    isCurrent: () => boolean;
  }) => Promise<{ consume: () => boolean } | null>;
  send: JumiaRetainedTransportPorts['sendVendorAttempt'];
}>;

function notSent(reason: 'binding' | 'cancelled' | 'credential' | 'input') {
  return new JumiaRetainedTransportError({ phase: 'not-sent', reason });
}

function checkTarget(
  loaded: JumiaRetainedTransportPorts['connection'],
  method: string,
  target: string,
  serialized: string | undefined
) {
  const { pathname, searchParams } = new URL(target);
  if (
    (pathname === '/orders' || pathname === '/catalog/products') &&
    searchParams.get('shopId') !== loaded.shopId
  )
    throw notSent('input');
  if (
    pathname === '/orders' &&
    loaded.marketplaceKey !== 'oauth' &&
    loaded.countryCode &&
    searchParams.get('country') !== loaded.countryCode
  )
    throw notSent('input');
  if (
    (pathname === '/orders/items' && !searchParams.get('orderId')) ||
    (pathname === '/orders/shipment-providers' &&
      !searchParams.get('orderItemId'))
  )
    throw notSent('input');
  const matchingMarketplace = (value: unknown) =>
    typeof value === 'string' &&
    !!value.trim() &&
    (loaded.marketplaceKey === 'oauth' ||
      loaded.marketplaceKey === 'default' ||
      value === loaded.marketplaceKey);
  if (
    pathname === '/consignment-stock' &&
    (!searchParams.get('sku') ||
      !matchingMarketplace(searchParams.get('businessClientCode')))
  )
    throw notSent('input');
  if (method === 'GET') return;
  if (
    serialized === undefined ||
    Buffer.byteLength(serialized) > JUMIA_MAX_WIRE_BODY_BYTES
  )
    throw notSent('input');
  if (
    pathname === '/feeds/products/create' ||
    pathname === '/consignment-order'
  ) {
    const data: unknown = JSON.parse(serialized);
    if (
      typeof data !== 'object' ||
      data === null ||
      !('shopId' in data) ||
      data.shopId !== loaded.shopId ||
      (pathname === '/consignment-order' &&
        (!('businessClientCode' in data) ||
          !matchingMarketplace(data.businessClientCode)))
    )
      throw notSent('input');
  }
}

const MAX_REQUEST_MS = 30_000;

export function createRetainedJumiaWebTransport(
  loaded: JumiaRetainedTransportPorts['connection'],
  expiresAt: number | undefined,
  options: RetainedJumiaWebOptions
): ReturnType<typeof createJumiaRetainedTransport> {
  if (
    !Object.hasOwn(operations, options.scope) ||
    (options.environment !== 'production' &&
      options.environment !== 'staging') ||
    options.environment !== loaded.environment ||
    loaded.shopId === 'oauth' ||
    !(options.signal instanceof AbortSignal)
  )
    throw notSent('binding');
  const allowed = new Set(operations[options.scope]);
  let last = performance.now();
  const wall = Date.now();
  if (
    expiresAt === undefined ||
    !Number.isSafeInteger(expiresAt) ||
    !Number.isFinite(last) ||
    last < 0 ||
    !Number.isSafeInteger(wall) ||
    wall <= 0 ||
    expiresAt <= wall
  )
    throw notSent('credential');
  const duration = Math.min(MAX_REQUEST_MS, expiresAt - wall);
  const deadline = last + duration;
  const signal = AbortSignal.any([
    options.signal,
    AbortSignal.timeout(duration),
  ]);
  let closed = false;
  const remaining = (now = performance.now()) => {
    const currentWall = Date.now();
    if (
      closed ||
      signal.aborted ||
      !Number.isFinite(now) ||
      now < last ||
      now >= deadline ||
      !Number.isSafeInteger(currentWall) ||
      currentWall < wall ||
      currentWall >= expiresAt
    ) {
      closed = true;
      return 0;
    }
    last = now;
    return Math.min(deadline - now, expiresAt - currentWall);
  };
  const current = () => remaining() > 0;
  const takeLocalTurn = createRetainedJumiaWebQuotaPacer();
  const attempt = createJumiaRetainedTransport(
    loaded,
    {
      connection: loaded,
      signal,
      reserveVendorSlot: async ({ signal: attemptSignal }) => {
        const settle = await takeLocalTurn(attemptSignal, remaining);
        if (!settle) return null;
        try {
          if (attemptSignal.aborted || !current()) return null;
          const permit = await options.reserve({
            deadline,
            signal: attemptSignal,
            isCurrent: current,
          });
          return permit && current()
            ? {
                consume: () =>
                  current() && permit.consume() === true && current(),
              }
            : null;
        } finally {
          settle();
        }
      },
      sendVendorAttempt: options.send,
    },
    async (response, method) => {
      if (
        response.status !== 200 &&
        (method === 'GET' ||
          (response.status !== 201 && response.status !== 202))
      ) {
        discardJumiaPreflightBody(response.body);
        throw new Error('Incomplete retained response');
      }
      const read = await readBoundedJumiaPreflightJson(
        response,
        signal,
        remaining
      );
      if (read.kind !== 'json') throw new Error('Invalid retained response');
      return read.body;
    },
    (method, url, serialized) => checkTarget(loaded, method, url, serialized)
  );
  return async (method, path, token, schema, body) => {
    if (!current()) throw notSent('cancelled');
    const operation = `${method} ${path.split('?', 1)[0]}`;
    const family = operation.replace(
      /^(GET \/(?:catalog\/attribute-sets|feeds)|PATCH \/consignment-order)\/[^/]+$/u,
      '$1/:id'
    );
    if (!allowed.has(family)) throw notSent('input');
    const result = await attempt(method, path, token, schema, body);
    if (!current())
      throw new JumiaRetainedTransportError({
        phase: 'attempted',
        reason: 'cancelled',
      });
    return result;
  };
}
