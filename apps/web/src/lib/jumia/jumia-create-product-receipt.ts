type CreateProductWireReceipt = Readonly<{
  status: number;
  contentType: string | null;
  hasContentRange: boolean;
  complete: boolean;
  bytes: Uint8Array;
}>;

type CreateProductReceipt =
  | Readonly<{ kind: 'receipt'; feedId: string }>
  | Readonly<{ kind: 'unknown' }>;

const UNKNOWN = Object.freeze({ kind: 'unknown' } as const);
const MAX_RECEIPT_BYTES = 1024;
const SINGLE_STRING_MEMBER =
  /^[ \t\r\n]*\{[ \t\r\n]*"(?:[^"\\]|\\.)*"[ \t\r\n]*:[ \t\r\n]*"(?:[^"\\]|\\.)*"[ \t\r\n]*\}[ \t\r\n]*$/;
const FEED_UUID =
  /^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;

/** Classify only the documented POST /feeds/products/create receipt.
 * The caller supplies already bounded body bytes with proven EOF. No outcome
 * here establishes product creation, approval, authority, or safe retry. */
export function classifyJumiaCreateProductReceipt(
  response: CreateProductWireReceipt | null
): CreateProductReceipt {
  if (
    response?.status !== 201 ||
    response.complete !== true ||
    response.hasContentRange !== false ||
    response.contentType?.split(';')[0]?.trim().toLowerCase() !==
      'application/json' ||
    !(response.bytes instanceof Uint8Array) ||
    response.bytes.byteLength > MAX_RECEIPT_BYTES
  )
    return UNKNOWN;

  try {
    const text = new TextDecoder('utf-8', {
      fatal: true,
      ignoreBOM: true,
    }).decode(response.bytes);
    // Require the exact, single-member receipt before JSON.parse can collapse
    // duplicate keys. Native parsing still validates all JSON escapes.
    if (!SINGLE_STRING_MEMBER.test(text)) return UNKNOWN;
    const body: unknown = JSON.parse(text);
    if (
      typeof body !== 'object' ||
      body === null ||
      !('feedId' in body) ||
      !Object.hasOwn(body, 'feedId') ||
      typeof body.feedId !== 'string' ||
      body.feedId.length !== 36 ||
      !FEED_UUID.test(body.feedId)
    )
      return UNKNOWN;
    return Object.freeze({ kind: 'receipt', feedId: body.feedId });
  } catch {
    return UNKNOWN;
  }
}
