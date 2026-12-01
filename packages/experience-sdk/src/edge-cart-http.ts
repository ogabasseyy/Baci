import type {
  ExperienceErrorCode,
  PublicCart,
  PublicCartCommand,
} from '@baci/shared/experience';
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

export function staleCartError(message: string) {
  return { status: 'error' as const, code: 'SNAPSHOT_STALE' as const, message };
}

const SERVER_CODE_MAP: Record<string, ExperienceErrorCode> = {
  quota_exceeded: 'QUOTA_EXCEEDED',
  idempotency_conflict: 'IDEMPOTENCY_CONFLICT',
  not_found: 'NOT_FOUND',
  refresh_required: 'SNAPSHOT_STALE',
  cart_locked: 'SNAPSHOT_STALE',
  account_cart_requires_trusted_flow: 'ACCOUNT_CART_REQUIRES_TRUSTED_FLOW',
};

export function mapServerCartErrorCode(
  status: number,
  code: string | undefined,
  fallback: ExperienceErrorCode
): ExperienceErrorCode {
  if (status === 429) return 'QUOTA_EXCEEDED';
  return (code ? SERVER_CODE_MAP[code] : undefined) ?? fallback;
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
const REBOOTSTRAP_CODES = new Set(
  'expired,not_found,unauthorized,missing_proof,invalid_proof'.split(',')
);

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

function isPlainObj(v: unknown): v is Record<string, unknown> {
  return Boolean(v && typeof v === 'object' && !Array.isArray(v));
}

function isNonEmptyStr(v: unknown): v is string {
  return typeof v === 'string' && v.length > 0;
}

function isValidRawCartLine(v: unknown): v is RawServerCartLine {
  if (!isPlainObj(v) || !isPlainObj(v.item)) return false;
  return (
    isNonEmptyStr(v.id) &&
    isNonEmptyStr(v.item.productId) &&
    (v.item.variantId === undefined || typeof v.item.variantId === 'string') &&
    typeof v.quantity === 'number' &&
    Number.isFinite(v.quantity) &&
    typeof v.unitPriceMinor === 'number' &&
    Number.isFinite(v.unitPriceMinor)
  );
}

function isValidRawCartSnapshot(v: unknown): v is RawServerCartSnapshot {
  return (
    isPlainObj(v) &&
    isNonEmptyStr(v.cartId) &&
    typeof v.version === 'number' &&
    Number.isSafeInteger(v.version) &&
    v.version >= 0 &&
    isNonEmptyStr(v.currency) &&
    typeof v.totalMinor === 'number' &&
    Number.isFinite(v.totalMinor) &&
    (v.expiresAt === undefined || typeof v.expiresAt === 'string') &&
    Array.isArray(v.lines) &&
    v.lines.every(isValidRawCartLine)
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
          if (isPlainObj(parsed)) parsedData = parsed;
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
    if (
      !isValidRawCartSnapshot(payload.cart) ||
      (payload.proof !== undefined && !isValidEdgeCartProofToken(payload.proof))
    ) {
      return null;
    }
    const nextToken =
      typeof payload.proof === 'string' ? payload.proof : fallbackToken;
    if (!isValidEdgeCartProofToken(nextToken)) return null;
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
