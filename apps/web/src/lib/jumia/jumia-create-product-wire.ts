import 'server-only';
import { Buffer } from 'node:buffer';
import { types } from 'node:util';
import { JumiaCreateProductSchema } from '@/schemas/jumia/create-product';
import { classifyJumiaCreateProductReceipt } from './jumia-create-product-receipt';
import { JUMIA_MAX_WIRE_BODY_BYTES } from './jumia-wire-limits';

const MAX_PRODUCTS = 1_000; // Matches R1 packing, not an authority check.
const MAX_RECEIPT_BYTES = 1_024;
const UNKNOWN = Object.freeze({ kind: 'unknown' } as const);

type Shape =
  | 'string'
  | 'number'
  | 'boolean'
  | { [key: string]: Shape }
  | [Shape];

// Only fields R1's canonical assembler emits. The generic provider schema
// deliberately permits extensions that are not authorized by this transport.
const PRICE = { currency: 'string', value: 'number' } satisfies Shape;
const PRODUCT: Shape = {
  name: { value: 'string' },
  description: { value: 'string' },
  parentSku: 'string',
  sellerSku: 'string',
  variation: 'string',
  brand: { code: 'number', name: 'string' },
  category: { code: 'number', name: 'string' },
  images: [{ url: 'string', primary: 'boolean' }],
  price: PRICE,
  businessClients: [{ businessClientCode: 'string', price: PRICE }],
  stock: 'number',
  attributes: [{ name: 'string', value: 'string' }],
};

function isPlainData(
  value: unknown,
  shape: Shape,
  budget: { left: number }
): boolean {
  if (--budget.left < 0) return false;
  if (typeof shape === 'string') {
    if (typeof value !== shape) return false;
    if (typeof value === 'string') {
      budget.left -= Buffer.byteLength(value);
      return budget.left >= 0;
    }
    return typeof value !== 'number' || Number.isFinite(value);
  }
  if (!value || typeof value !== 'object' || types.isProxy(value)) return false;
  if (Array.isArray(shape)) {
    if (
      !Array.isArray(value) ||
      Object.getPrototypeOf(value) !== Array.prototype ||
      value.length > budget.left ||
      Reflect.ownKeys(value).length !== value.length + 1
    )
      return false;
    for (let i = 0; i < value.length; i++) {
      const item = Object.getOwnPropertyDescriptor(value, String(i));
      if (
        !item?.enumerable ||
        !Object.hasOwn(item, 'value') ||
        !isPlainData(item.value, shape[0], budget)
      )
        return false;
    }
    return true;
  }
  if (
    Object.getPrototypeOf(value) !== Object.prototype ||
    Reflect.ownKeys(value).length !== Object.keys(shape).length
  )
    return false;
  return Object.entries(shape).every(([key, child]) => {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    return (
      descriptor?.enumerable === true &&
      Object.hasOwn(descriptor, 'value') &&
      isPlainData(descriptor.value, child, budget)
    );
  });
}

type Target = Readonly<{
  shopId: string;
  businessClientCode: string;
  localCurrency: 'NGN';
  categoryCode: number;
}>;

/** Bind the digest to the immutable string actually delivered to HTTPS. */
export function prepareJumiaCreateWireBody(
  products: unknown,
  target: Target
): { body: string; sellerSkus: readonly string[] } | null {
  if (
    target.localCurrency !== 'NGN' ||
    !Array.isArray(products) ||
    types.isProxy(products) ||
    products.length < 1 ||
    products.length > MAX_PRODUCTS ||
    !isPlainData(products, [PRODUCT], { left: JUMIA_MAX_WIRE_BODY_BYTES })
  )
    return null;

  const body = JSON.stringify({ shopId: target.shopId, products });
  if (Buffer.byteLength(body) > JUMIA_MAX_WIRE_BODY_BYTES) return null;
  // Validate the serialized representation, not caller objects or provider
  // display fields. The SKU list is ordered as in the admitted wire body.
  const decoded = JSON.parse(body) as { shopId: string; products: unknown[] };
  if (
    decoded.shopId !== target.shopId ||
    !isPlainData(decoded.products, [PRODUCT], {
      left: JUMIA_MAX_WIRE_BODY_BYTES,
    })
  )
    return null;
  const sellerSkus = new Set<string>();
  for (const product of decoded.products) {
    const parsed = JumiaCreateProductSchema.safeParse(product);
    if (!parsed.success) return null;
    const { businessClients, category, sellerSku } = parsed.data;
    if (
      category.code !== target.categoryCode ||
      businessClients?.length !== 1 ||
      businessClients[0].businessClientCode !== target.businessClientCode ||
      businessClients[0].price?.currency !== target.localCurrency ||
      typeof businessClients[0].price?.value !== 'number' ||
      sellerSku.trim().length === 0 ||
      sellerSkus.has(sellerSku)
    )
      return null;
    sellerSkus.add(sellerSku);
  }
  return { body, sellerSkus: Object.freeze([...sellerSkus]) };
}

function discard(stream: { cancel(): Promise<unknown> } | null) {
  void stream?.cancel().catch(() => undefined);
}

export async function readJumiaCreateWireReceipt(
  response: Response,
  url: string,
  signal: AbortSignal
) {
  const { headers, body } = response;
  const length = headers.get('content-length');
  const encoding = headers.get('content-encoding');
  if (
    signal.aborted ||
    response.status !== 201 ||
    response.redirected ||
    (response.url && response.url !== url) ||
    headers.has('content-range') ||
    (encoding !== null && encoding.toLowerCase() !== 'identity') ||
    (length !== null &&
      (!/^\d+$/.test(length) || Number(length) > MAX_RECEIPT_BYTES)) ||
    !body ||
    body.locked
  ) {
    discard(body);
    return UNKNOWN;
  }

  const reader = body.getReader();
  const abort = () => discard(reader);
  signal.addEventListener('abort', abort, { once: true });
  const bytes = new Uint8Array(MAX_RECEIPT_BYTES);
  let size = 0;
  try {
    while (!signal.aborted) {
      const { done, value } = await reader.read();
      if (signal.aborted) break;
      if (done) {
        if (length !== null && size !== Number(length)) break;
        return classifyJumiaCreateProductReceipt({
          status: response.status,
          contentType: headers.get('content-type'),
          hasContentRange: false,
          complete: true,
          bytes: bytes.subarray(0, size),
        });
      }
      if (
        !(value instanceof Uint8Array) ||
        value.byteLength > bytes.length - size
      )
        break;
      bytes.set(value, size);
      size += value.byteLength;
    }
  } catch {
    // Invalid framing or interrupted stream never proves a complete receipt.
  } finally {
    signal.removeEventListener('abort', abort);
    discard(reader);
    reader.releaseLock();
  }
  return UNKNOWN;
}
