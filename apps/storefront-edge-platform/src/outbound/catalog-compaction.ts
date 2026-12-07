import { MAX_OUTBOUND_RESPONSE_BYTES } from './supabase-rpc';

function truncateString(value: unknown, maxChars: number): unknown {
  if (typeof value !== 'string' || value.length <= maxChars) return value;
  return `${value.slice(0, maxChars)}…`;
}

function compactProductItem(
  raw: unknown,
  descLimit: number | null,
  specsLimit: number | null,
  variantLimit?: number
): unknown {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return raw;
  const prod = { ...(raw as Record<string, unknown>) };
  if (descLimit === null) {
    delete prod.description;
  } else if ('description' in prod) {
    prod.description = truncateString(prod.description, descLimit);
  }
  if (specsLimit === null) {
    delete prod.shortSpecs;
  } else if ('shortSpecs' in prod) {
    prod.shortSpecs = truncateString(prod.shortSpecs, specsLimit);
  }
  if (
    typeof variantLimit === 'number' &&
    Array.isArray(prod.variants) &&
    prod.variants.length > variantLimit
  ) {
    prod.variants = prod.variants.slice(0, variantLimit);
  }
  return prod;
}

/**
 * Enforces the 256 KiB public catalog envelope ceiling by applying progressive
 * scalar truncation / emergency compact projection before rejecting.
 */
export function compactCatalogEnvelopeWithinBudget(
  envelope: Record<string, unknown>
): Record<string, unknown> {
  const enc = new TextEncoder();
  const fits = (candidate: Record<string, unknown>) =>
    enc.encode(JSON.stringify(candidate)).byteLength <=
    MAX_OUTBOUND_RESPONSE_BYTES;

  if (fits(envelope)) return envelope;

  // Pass 1: Bounded scalar truncation on descriptions and shortSpecs
  const truncated: Record<string, unknown> = {
    ...envelope,
    ...(Array.isArray(envelope.products)
      ? {
          products: envelope.products.map((p) =>
            compactProductItem(p, 512, 256)
          ),
        }
      : {}),
    ...(envelope.product && typeof envelope.product === 'object'
      ? { product: compactProductItem(envelope.product, 8_192, 512) }
      : {}),
  };
  if (fits(truncated)) return truncated;

  // Pass 2: Emergency compact projection stripping list descriptions/shortSpecs and capping list variants
  const emergency: Record<string, unknown> = {
    ...truncated,
    ...(Array.isArray(truncated.products)
      ? {
          products: truncated.products.map((p) =>
            compactProductItem(p, null, null, 16)
          ),
        }
      : {}),
    ...(truncated.product && typeof truncated.product === 'object'
      ? { product: compactProductItem(truncated.product, 2_048, null, 50) }
      : {}),
  };
  if (fits(emergency)) return emergency;

  throw new Error('OUTBOUND_RESPONSE_OVERSIZE');
}
