import 'server-only';
import { Buffer } from 'node:buffer';
import { z } from 'zod';
import {
  isBoundedJumiaStorageKey,
  isJumiaOrderUuid,
} from './web-order-sync-selection';

const uuid = z.custom<string>(
  (value) => isJumiaOrderUuid(value) && !/^(?:0|-)+$|^(?:f|-)+$/u.test(value)
);
const sku = z
  .string()
  .max(256)
  .refine(
    (value) =>
      value.length <= 256 &&
      value.trim().length > 0 &&
      !value.includes('\0') &&
      Buffer.byteLength(value) <= 256 &&
      Buffer.from(value).toString() === value
  );
const marketKey = z.custom<string>(
  (value) =>
    isBoundedJumiaStorageKey(value) &&
    !['default', 'oauth'].includes(value.toLowerCase())
);
const country = z.string().regex(/^[A-Z]{2}$/u);
const marketplace = z.strictObject({
  marketplaceKey: marketKey,
  countryCode: country,
});
const common = {
  environment: z.enum(['staging', 'production']),
  merchantId: uuid,
  integrationId: uuid,
  shopId: uuid,
  grantRevision: z
    .string()
    .refine(
      (value) =>
        /^[1-9][0-9]{0,18}$/u.test(value) &&
        BigInt(value) <= 9223372036854775807n
    ),
};
const scope = z.discriminatedUnion('connectionType', [
  z.strictObject({
    ...common,
    connectionType: z.literal('oauth'),
    familyId: uuid,
  }),
  z.strictObject({
    ...common,
    ...marketplace.shape,
    connectionType: z.literal('self_authorization'),
    authorizationId: uuid,
  }),
]);
export const lookup = z.strictObject({
  purpose: z.literal('stock-target-read'),
  lookupId: uuid,
  observationId: uuid,
  sellerSku: sku,
  expiresAt: z.int().positive(),
  marketplace,
  scope,
});
export type Identity = Readonly<z.infer<typeof lookup>>;
const businessClient = z.object({
  code: marketKey,
  countryCode: country,
  status: z.enum(['ACTIVE', 'INACTIVE', 'DELETED']),
  qc: z.object({ status: z.string() }).optional(),
});
const stockRow = z.object({
  id: uuid,
  sellerSku: sku,
  globalStock: z.int().nonnegative(),
  lastStockUpdatedAt: z.iso.datetime({ offset: true }),
});
function completePage<T extends z.ZodType>(row: T) {
  return z.strictObject({
    products: z.tuple([row]),
    isLastPage: z.literal(true),
    nextToken: z.null().optional(),
  });
}
const productsPage = completePage(
  z.object({
    id: uuid,
    shop: z.object({ id: uuid }),
    // Validate the target marketplace only after finding the exact variation.
    variations: z
      .array(
        z.object({ id: uuid, sellerSku: sku, businessClients: z.unknown() })
      )
      .min(1)
      .max(100),
  })
);
export const stockPage = completePage(stockRow);

export function sameScope(
  expected: Identity['scope'],
  actual: unknown
): boolean {
  const parsed = scope.safeParse(actual);
  return (
    parsed.success && JSON.stringify(expected) === JSON.stringify(parsed.data)
  );
}

export function selectVariation(value: unknown, identity: Identity) {
  const result = productsPage.safeParse(value);
  if (!result.success) return null;
  const [product] = result.data.products;
  const ids = product.variations.map(({ id }) => id);
  if (
    product.shop.id !== identity.scope.shopId ||
    ids.includes(product.id) ||
    new Set(ids).size !== ids.length
  )
    return null;
  const matches = product.variations.filter(
    ({ sellerSku }) => sellerSku === identity.sellerSku
  );
  const target = matches[0];
  if (!target || matches.length !== 1) return null;
  const clients = z
    .array(businessClient)
    .min(1)
    .max(32)
    .safeParse(target.businessClients);
  if (!clients.success) return null;
  const active = clients.data.filter(({ status }) => status === 'ACTIVE');
  const market = active[0];
  if (
    !market ||
    active.length !== 1 ||
    new Set(clients.data.map(({ code }) => code)).size !==
      clients.data.length ||
    market.code !== identity.marketplace.marketplaceKey ||
    market.countryCode !== identity.marketplace.countryCode ||
    market.qc?.status !== 'APPROVED'
  )
    return null;
  return { productSetSid: product.id, variationSid: target.id };
}
