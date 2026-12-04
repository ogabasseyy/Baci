import type {
  JumiaRetainedRequestMethod,
  JumiaRetainedTransportPorts,
} from './jumia-retained-transport';

const FIXED_OPERATIONS = new Map<string, readonly string[]>([
  ['GET /shops', []],
  ['GET /catalog/products', ['token', 'status', 'shopId', 'sellerSku']],
  ['GET /catalog/categories', ['page']],
  ['GET /catalog/brands', ['page']],
  ['GET /catalog/stock', ['nextToken', 'sellerSku']],
  [
    'GET /orders',
    [
      'status',
      'createdAfter',
      'createdBefore',
      'updatedAfter',
      'updatedBefore',
      'country',
      'shopId',
      'sort',
      'size',
      'nextToken',
    ],
  ],
  ['GET /orders/items', ['orderId']],
  ['GET /orders/shipment-providers', ['orderItemId']],
  ['GET /consignment-stock', ['businessClientCode', 'sku']],
  ['POST /v2/orders/pack', []],
  ['POST /orders/ready-to-ship', []],
  ['PUT /orders/cancel', []],
  ['POST /orders/print-labels', []],
  ['POST /consignment-order', []],
  // Existing retained endpoints, not new feed or stock send entrypoints.
  ['POST /feeds/products/create', []],
  ['POST /feeds/products/update', []],
  ['POST /feeds/products/stock', []],
  ['POST /feeds/products/status', []],
  ['POST /feeds/products/price', []],
]);

// Single safe ID segments only, with no dot normalization, escapes or slashes.
const ID_OPERATION =
  /^(?:GET \/(?:catalog\/attribute-sets|feeds)|PATCH \/consignment-order)\/[A-Za-z0-9_~-][A-Za-z0-9._~-]*$/u;

export function jumiaRetainedVendorUrl(
  origin: string,
  scope: JumiaRetainedTransportPorts['connection'],
  method: JumiaRetainedRequestMethod,
  path: string
): string {
  if (!path.startsWith('/') || path.startsWith('//') || /[\s\\#]/u.test(path)) {
    throw new Error('Invalid retained request target');
  }
  const requestUrl = new URL(`${origin}${path}`);
  const operation = `${method} ${path.split('?', 1)[0]}`;
  const allowed =
    FIXED_OPERATIONS.get(operation) ??
    (ID_OPERATION.test(operation) ? [] : undefined);
  if (
    !allowed ||
    requestUrl.origin !== origin ||
    requestUrl.href !== `${origin}${path}`
  ) {
    throw new Error('Invalid retained request target');
  }
  const seen = new Set<string>();
  for (const [key, value] of requestUrl.searchParams) {
    if (
      !allowed.includes(key) ||
      value.trim() === '' ||
      (key !== 'orderItemId' && seen.has(key)) ||
      (key === 'shopId' && value !== scope.shopId) ||
      (key === 'country' &&
        scope.countryCode !== null &&
        value !== scope.countryCode)
    )
      throw new Error('Invalid retained request target');
    seen.add(key);
  }
  return requestUrl.href;
}
