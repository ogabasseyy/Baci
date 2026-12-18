import 'server-only';
import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import {
  type JumiaCreatePreparationAuthority as Authority,
  createJumiaCreatePreparationFrameBinder,
  isJumiaCreatePreparationId as isUuid,
} from './jumia-create-prepare-frames';
import type { JumiaCreateWork } from './jumia-create-product-transport';
import { prepareJumiaCreateWireBody } from './jumia-create-product-wire';
import {
  type JumiaCanonicalPreflightInput,
  prepareJumiaProductFeed,
} from './prepare-product-feed';
import {
  type JumiaPreparedFamilyRecord,
  packJumiaProductFamilies,
} from './prepare-product-feed-families';

export type JumiaCreatePreparationSelection = Authority &
  Readonly<{
    inputs: readonly JumiaCanonicalPreflightInput[];
  }>;

type Pack = Readonly<{
  attributeSetId: string;
  categoryCode: number;
  businessClientCode: string;
  wireBody: string;
}>;

export type JumiaCreateFinalize = (
  batchId: string,
  proofId: string,
  packs: readonly Pack[],
  signal: AbortSignal,
  acceptsProvisional: (frames: unknown) => boolean
) => Promise<unknown>;

const MAX_SOURCE_PRODUCTS = 500; // R2 acceptance.
const MAX_ACCEPTED_ITEMS = 2_000;
const SCOPE_KEYS = [
  'environment',
  'merchantId',
  'integrationId',
  'authorizationId',
  'grantRevision',
  'shopId',
  'businessClientCode',
  'countryCode',
  'localCurrency',
] as const;

function isSha256(value: unknown): boolean {
  return (
    typeof value === 'string' &&
    /^[a-f0-9]{64}$/u.test(value) &&
    value.length === 64
  );
}

function validAuthority(authority: Authority): boolean {
  const { scope, batchId, epochId, proofId, requestFingerprint, sourceDigest } =
    authority;
  const {
    environment,
    merchantId,
    integrationId,
    authorizationId,
    shopId,
    grantRevision,
    businessClientCode,
    countryCode,
    localCurrency,
  } = scope;
  return (
    Reflect.ownKeys(scope).length === SCOPE_KEYS.length &&
    SCOPE_KEYS.every((key) => Object.hasOwn(scope, key)) &&
    (environment === 'production' || environment === 'staging') &&
    [
      merchantId,
      integrationId,
      authorizationId,
      shopId,
      batchId,
      epochId,
      proofId,
    ].every(isUuid) &&
    typeof grantRevision === 'string' &&
    /^[1-9][0-9]{0,18}$/u.test(grantRevision) &&
    grantRevision.trim() === grantRevision &&
    BigInt(grantRevision) <= 9223372036854775807n &&
    countryCode === 'NG' &&
    localCurrency === 'NGN' &&
    typeof businessClientCode === 'string' &&
    businessClientCode.length > 0 &&
    businessClientCode.trim() === businessClientCode &&
    Buffer.byteLength(businessClientCode) <= 256 &&
    !/[\p{Cc}\p{Cs}]/u.test(businessClientCode) &&
    !['default', 'oauth', 'unknown', 'null', 'undefined'].includes(
      businessClientCode.toLowerCase()
    ) &&
    isSha256(requestFingerprint) &&
    isSha256(sourceDigest)
  );
}

function freezeTree<T>(value: T): T {
  if (value && typeof value === 'object') {
    for (const child of Object.values(value)) freezeTree(child);
    Object.freeze(value);
  }
  return value;
}

function isReadonlyArray(value: unknown): value is readonly unknown[] {
  return Array.isArray(value);
}

function preparePacks(
  authority: Authority,
  inputs: readonly JumiaCanonicalPreflightInput[]
) {
  if (
    !isReadonlyArray(inputs) ||
    inputs.length < 1 ||
    inputs.length > MAX_SOURCE_PRODUCTS
  )
    return null;
  const { scope } = authority;
  const { selectionId, sourceCategoryId } = inputs[0];
  if (
    !isUuid(selectionId) ||
    selectionId === authority.batchId ||
    !isUuid(sourceCategoryId)
  )
    return null;
  const families: JumiaPreparedFamilyRecord[] = [];
  const productIds = new Set<string>();
  const variantIds = new Set<string>();
  const categorySets = new Map<number, string>();
  for (const input of inputs) {
    const { product, variants } = input.source;
    const { destination } = input;
    const { code, attributeSetId } = input.mapping.category;
    const observedSet = categorySets.get(code);
    if (
      input.selectionId !== selectionId ||
      input.sourceCategoryId !== sourceCategoryId ||
      !isSha256(input.sourceVersion) ||
      !isUuid(product.id) ||
      productIds.has(product.id) ||
      input.merchantId !== scope.merchantId ||
      product.merchantId !== scope.merchantId ||
      destination.shopId !== scope.shopId ||
      destination.businessClientCode !== scope.businessClientCode ||
      destination.countryCode !== scope.countryCode ||
      destination.localCurrency !== scope.localCurrency ||
      !isUuid(attributeSetId) ||
      (observedSet !== undefined && observedSet !== attributeSetId) ||
      variants.length > MAX_ACCEPTED_ITEMS + 1 ||
      product.hasVariants !==
        variants.some((variant) => !variant.isInventoryAnchor)
    )
      return null;
    for (const variant of variants) {
      if (!isUuid(variant.id) || variantIds.has(variant.id)) return null;
      variantIds.add(variant.id);
    }
    productIds.add(product.id);
    categorySets.set(code, attributeSetId);
    const result = prepareJumiaProductFeed(input);
    if (!result.success) return null;
    for (const { records, ...family } of result.families) {
      for (const record of records) {
        // Private SQL finalization applies these UTF-8 identity bounds too.
        if (
          Buffer.byteLength(record.sellerSku) > 512 ||
          Buffer.byteLength(record.parentSku) > 512 ||
          record.variation.trim() === '' ||
          Buffer.byteLength(record.variation) > 2048
        )
          return null;
        families.push({ ...family, record });
        if (families.length > MAX_ACCEPTED_ITEMS) return null;
      }
    }
  }
  const packed = packJumiaProductFamilies(families);
  if (!packed.success || packed.feeds.length < 1) return null;
  const output: {
    pack: Pack;
    products: JumiaCreateWork['products'];
    sellerSkus: readonly string[];
    wireSha256: string;
  }[] = [];
  for (const { records, ...group } of packed.feeds) {
    const wire = prepareJumiaCreateWireBody(records, {
      shopId: scope.shopId,
      businessClientCode: group.businessClientCode,
      localCurrency: scope.localCurrency,
      categoryCode: group.categoryCode,
    });
    if (!wire) return null;
    output.push({
      pack: Object.freeze({ ...group, wireBody: wire.body }),
      products: freezeTree(records),
      sellerSkus: wire.sellerSkus,
      wireSha256: createHash('sha256').update(wire.body, 'utf8').digest('hex'),
    });
  }
  return output;
}

/** Dormant private server bridge. The actor must supply verified R1 inputs
 * from the exact accepted snapshot, not infer projection or evidence from
 * the R2/R3 stamp. In particular, R3 sourceDigest covers accepted item
 * identities and SQL source versions, not JS-serialized R1 evidence.
 *
 * finalize must validate raw provisional frames via acceptsProvisional before
 * COMMIT and surface {status:'committed', frames} only after that transaction
 * succeeds. Statement results, readback and ambiguous acknowledgments must
 * never be promoted.
 */
export function makeJumiaCreatePreparation(finalize: JumiaCreateFinalize) {
  return async (
    selection: JumiaCreatePreparationSelection,
    signal: AbortSignal
  ): Promise<readonly JumiaCreateWork[] | null> => {
    if (signal.aborted) return null;
    const startedAt = Date.now();
    try {
      const {
        batchId,
        epochId,
        scope,
        requestFingerprint,
        sourceDigest,
        proofId,
        inputs,
      } = structuredClone(selection);
      const authority = {
        batchId,
        epochId,
        scope: Object.freeze(scope),
        requestFingerprint,
        sourceDigest,
        proofId,
      };
      if (!validAuthority(authority)) return null;
      const prepared = preparePacks(authority, inputs);
      if (!prepared || signal.aborted) return null;
      const binder = createJumiaCreatePreparationFrameBinder(
        authority,
        prepared,
        startedAt,
        signal
      );
      const ack = await finalize(
        batchId,
        proofId,
        Object.freeze(prepared.map((item) => item.pack)),
        signal,
        binder.acceptsProvisional
      );
      return binder.bindCommitted(ack);
    } catch {
      return null;
    }
  };
}
