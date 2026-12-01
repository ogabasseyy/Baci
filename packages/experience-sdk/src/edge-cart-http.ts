import type { PublicCart, PublicCartCommand } from '@baci/shared/experience';
import {
  EDGE_CART_CREDENTIAL_HEADER,
  getOrCreateEdgeClientCredential,
  isValidEdgeCartProofToken,
  type StorageLike,
  type StoredEdgeCartSession,
  writeEdgeCartSession,
} from './edge-cart-storage';

export type EdgeAddInput = Omit<
  Extract<PublicCartCommand, { kind: 'add' }>,
  'kind'
>;

export type PendingCartMutation =
  | { kind: 'create'; operationId: string; input: EdgeAddInput }
  | {
      kind: 'command';
      operationId: string;
      expectedVersion: number;
      command: Record<string, unknown>;
      fallbackAdd?: EdgeAddInput;
    };

export function buildCartLineItem(input: EdgeAddInput) {
  return {
    productId: input.productId,
    ...(input.variantId ? { variantId: input.variantId } : {}),
    ...(input.condition ? { condition: input.condition } : {}),
    ...(input.options ? { options: input.options } : {}),
  };
}

export function staleCartError(message: string): {
  status: 'error';
  code: 'SNAPSHOT_STALE';
  message: string;
} {
  return { status: 'error', code: 'SNAPSHOT_STALE', message };
}

export interface RawServerCartLine {
  id: string;
  item: { productId: string; variantId?: string };
  quantity: number;
  unitPriceMinor: number;
}

export interface RawServerCartSnapshot {
  cartId: string;
  version: number;
  currency: string;
  totalMinor: number;
  expiresAt?: string;
  lines: RawServerCartLine[];
}

export type EdgeCartJsonResponse =
  | { ok: true; status: number; data: Record<string, unknown> }
  | {
      ok: false;
      timedOut: boolean;
      status: number;
      data: Record<string, unknown>;
    };

const TIMEOUT_REASON = Symbol('edge-cart-timeout');

const REBOOTSTRAP_CODES: ReadonlySet<string> = new Set([
  'expired',
  'not_found',
  'unauthorized',
  'missing_proof',
  'invalid_proof',
]);

export function normalizeEdgeApiOrigin(rawOrigin: string): string {
  const parsed = new URL(rawOrigin);
  const isAllowedProtocol =
    parsed.protocol === 'https:' ||
    (parsed.protocol === 'http:' && parsed.hostname === 'localhost');
  if (
    !isAllowedProtocol ||
    parsed.username !== '' ||
    parsed.password !== '' ||
    parsed.pathname !== '/' ||
    parsed.search !== '' ||
    parsed.hash !== ''
  ) {
    throw new Error(`Invalid edge cart API origin: "${rawOrigin}"`);
  }
  return parsed.origin;
}

function isValidRawCartLine(value: unknown): value is RawServerCartLine {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const line = value as Partial<RawServerCartLine>;
  const item = line.item as Partial<RawServerCartLine['item']> | undefined;
  return (
    typeof line.id === 'string' &&
    line.id.length > 0 &&
    Boolean(item && typeof item === 'object' && !Array.isArray(item)) &&
    typeof item?.productId === 'string' &&
    item.productId.length > 0 &&
    (item.variantId === undefined || typeof item.variantId === 'string') &&
    typeof line.quantity === 'number' &&
    Number.isFinite(line.quantity) &&
    typeof line.unitPriceMinor === 'number' &&
    Number.isFinite(line.unitPriceMinor)
  );
}

function isValidRawCartSnapshot(
  value: unknown
): value is RawServerCartSnapshot {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const cart = value as Partial<RawServerCartSnapshot>;
  return (
    typeof cart.cartId === 'string' &&
    cart.cartId.length > 0 &&
    typeof cart.version === 'number' &&
    Number.isSafeInteger(cart.version) &&
    cart.version >= 0 &&
    typeof cart.currency === 'string' &&
    cart.currency.length > 0 &&
    typeof cart.totalMinor === 'number' &&
    Number.isFinite(cart.totalMinor) &&
    (cart.expiresAt === undefined || typeof cart.expiresAt === 'string') &&
    Array.isArray(cart.lines) &&
    cart.lines.every(isValidRawCartLine)
  );
}

export function toPublicCart(snapshot: RawServerCartSnapshot): PublicCart {
  return {
    version: snapshot.version,
    currency: snapshot.currency,
    total: snapshot.totalMinor / 100,
    lines: snapshot.lines.map((line) => ({
      lineId: line.id,
      productId: line.item.productId,
      ...(line.item.variantId ? { variantId: line.item.variantId } : {}),
      quantity: line.quantity,
      price: line.unitPriceMinor / 100,
    })),
  };
}

export function emptyPublicCart(currency: string): PublicCart {
  return { lines: [], total: 0, currency, version: 0 };
}

export function isRebootstrapTrigger(
  status: number,
  code: string | undefined
): boolean {
  return (
    status === 401 ||
    status === 404 ||
    status === 410 ||
    (typeof code === 'string' && REBOOTSTRAP_CODES.has(code))
  );
}

export function createEdgeCartHttpTransport(deps: {
  apiOrigin: string;
  merchantSlug: string;
  defaultCurrency: string;
  timeoutMs: number;
  fetchFn: typeof fetch;
  nowFn: () => number;
  storage?: StorageLike;
}) {
  const requestJson = async (
    path: string,
    init: { method: 'GET' | 'POST'; token?: string; body?: unknown }
  ): Promise<EdgeCartJsonResponse> => {
    const clientCredential = getOrCreateEdgeClientCredential(deps.storage);
    const headers: Record<string, string> = {
      accept: 'application/json',
      [EDGE_CART_CREDENTIAL_HEADER]: clientCredential,
    };
    if (init.token) headers.authorization = `Bearer ${init.token}`;
    if (init.body !== undefined) headers['content-type'] = 'application/json';

    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(TIMEOUT_REASON), deps.timeoutMs);
    try {
      const response = await deps.fetchFn(`${deps.apiOrigin}${path}`, {
        method: init.method,
        headers,
        body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
        credentials: 'omit',
        mode: 'cors',
        signal: ctrl.signal,
      });
      const rawText = await response.text();
      let parsedData: Record<string, unknown> | null = null;
      if (rawText.trim() !== '') {
        try {
          const parsed: unknown = JSON.parse(rawText);
          if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
            parsedData = parsed as Record<string, unknown>;
          }
        } catch {
          parsedData = null;
        }
      }
      if (!parsedData) {
        return {
          ok: false,
          timedOut: false,
          status: response.status,
          data: {},
        };
      }
      return response.ok
        ? { ok: true, status: response.status, data: parsedData }
        : {
            ok: false,
            timedOut: false,
            status: response.status,
            data: parsedData,
          };
    } catch {
      const timedOut =
        ctrl.signal.aborted && ctrl.signal.reason === TIMEOUT_REASON;
      return { ok: false, timedOut, status: 0, data: {} };
    } finally {
      clearTimeout(timer);
    }
  };

  const bootstrapSession = async (): Promise<StoredEdgeCartSession | null> => {
    const res = await requestJson('/api/storefront/cart/bootstrap', {
      method: 'POST',
      body: { merchantSlug: deps.merchantSlug },
    });
    if (!res.ok || !isValidEdgeCartProofToken(res.data.proof)) return null;
    return writeEdgeCartSession(
      deps.merchantSlug,
      {
        token: res.data.proof,
        scope: 'bootstrap',
        cartId: null,
        version: 0,
        currency: deps.defaultCurrency,
        serverExpiresAt:
          typeof res.data.expiresAt === 'string' ? res.data.expiresAt : null,
      },
      deps.nowFn(),
      deps.storage
    );
  };

  const persistServerCart = (
    fallbackToken: string,
    payload: Record<string, unknown>
  ): PublicCart | null => {
    if (!isValidRawCartSnapshot(payload.cart)) {
      return null;
    }
    if (
      payload.proof !== undefined &&
      !isValidEdgeCartProofToken(payload.proof)
    ) {
      return null;
    }
    const nextToken =
      typeof payload.proof === 'string' ? payload.proof : fallbackToken;
    if (!isValidEdgeCartProofToken(nextToken)) {
      return null;
    }
    const cart = payload.cart;
    const publicCart = toPublicCart(cart);
    writeEdgeCartSession(
      deps.merchantSlug,
      {
        token: nextToken,
        scope: 'session',
        cartId: cart.cartId,
        version: cart.version,
        currency: cart.currency || deps.defaultCurrency,
        serverExpiresAt: cart.expiresAt ?? null,
      },
      deps.nowFn(),
      deps.storage
    );
    return publicCart;
  };

  return { requestJson, bootstrapSession, persistServerCart };
}
