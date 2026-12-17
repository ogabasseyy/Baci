import 'server-only';
import { types } from 'node:util';
import type { JumiaCreateWork } from './jumia-create-product-transport';

export type JumiaCreatePreparationAuthority = Readonly<
  Pick<
    JumiaCreateWork,
    'batchId' | 'epochId' | 'scope' | 'requestFingerprint' | 'sourceDigest'
  > & { proofId: string }
>;

type PreparedFrame = Readonly<{
  pack: Pick<JumiaCreateWork, 'categoryCode' | 'attributeSetId'>;
  products: JumiaCreateWork['products'];
  sellerSkus: readonly string[];
  wireSha256: string;
}>;

const MAX_PROOF_AGE_MS = 30_000; // R3 proof_receipt validity constraint.
const UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;

export function isJumiaCreatePreparationId(value: unknown): value is string {
  return typeof value === 'string' && value.length === 36 && UUID.test(value);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return (
    value !== null &&
    typeof value === 'object' &&
    !types.isProxy(value) &&
    Object.getPrototypeOf(value) === Object.prototype
  );
}

function isArray(value: unknown, length: number): value is readonly unknown[] {
  return (
    Array.isArray(value) &&
    !types.isProxy(value) &&
    Object.getPrototypeOf(value) === Array.prototype &&
    value.length === length &&
    Reflect.ownKeys(value).length === length + 1
  );
}

function data(object: object, key: PropertyKey): unknown {
  const descriptor = Object.getOwnPropertyDescriptor(object, key);
  return descriptor?.enumerable && Object.hasOwn(descriptor, 'value')
    ? descriptor.value
    : undefined;
}

// Exact plain JSON comparison for the known, locally constructed frame shape.
function matches(value: unknown, expected: unknown): boolean {
  if (expected === null || typeof expected !== 'object')
    return value === expected;
  if (Array.isArray(expected)) {
    return (
      isArray(value, expected.length) &&
      expected.every((item, index) => matches(data(value, index), item))
    );
  }
  return (
    isRecord(expected) &&
    isRecord(value) &&
    Reflect.ownKeys(value).length === Object.keys(expected).length &&
    Object.keys(expected).every((key) =>
      matches(data(value, key), expected[key])
    )
  );
}

function matchFrames(
  frames: unknown,
  authority: JumiaCreatePreparationAuthority,
  prepared: readonly PreparedFrame[],
  startedAt: number,
  signal: AbortSignal
) {
  if (signal.aborted || !isArray(frames, prepared.length)) return null;
  const first = data(frames, 0);
  if (!isRecord(first)) return null;
  const expiresAt = data(first, 'expiresAt');
  if (
    typeof expiresAt !== 'number' ||
    !Number.isSafeInteger(expiresAt) ||
    expiresAt > startedAt + MAX_PROOF_AGE_MS ||
    expiresAt <= Date.now()
  )
    return null;
  const feedGroupIds: string[] = [];
  const usedIds = new Set([
    authority.batchId,
    authority.epochId,
    authority.proofId,
  ]);
  for (let i = 0; i < prepared.length; i++) {
    const { pack, sellerSkus, wireSha256 } = prepared[i];
    const frame = data(frames, i);
    if (!isRecord(frame)) return null;
    const feedGroupId = data(frame, 'feedGroupId');
    if (!isJumiaCreatePreparationId(feedGroupId) || usedIds.has(feedGroupId))
      return null;
    const target = {
      ...authority,
      feedGroupId,
      expiresAt,
      categoryCode: pack.categoryCode,
      attributeSetId: pack.attributeSetId,
    };
    if (!matches(frame, { ...target, sellerSkus, wireSha256 })) return null;
    usedIds.add(feedGroupId);
    feedGroupIds.push(feedGroupId);
  }
  const finishedAt = Date.now();
  return !signal.aborted && finishedAt >= startedAt && finishedAt < expiresAt
    ? { expiresAt, feedGroupIds }
    : null;
}

/** Validate the statement result before committing, then independently
 * validate the positive COMMIT acknowledgment before projecting work. */
export function createJumiaCreatePreparationFrameBinder(
  authority: JumiaCreatePreparationAuthority,
  prepared: readonly PreparedFrame[],
  startedAt: number,
  signal: AbortSignal
) {
  return {
    acceptsProvisional(frames: unknown): boolean {
      return (
        matchFrames(frames, authority, prepared, startedAt, signal) !== null
      );
    },
    bindCommitted(ack: unknown): readonly JumiaCreateWork[] | null {
      if (
        !isRecord(ack) ||
        Reflect.ownKeys(ack).length !== 2 ||
        data(ack, 'status') !== 'committed'
      )
        return null;
      const matched = matchFrames(
        data(ack, 'frames'),
        authority,
        prepared,
        startedAt,
        signal
      );
      if (!matched) return null;
      const { proofId: _proofId, ...workAuthority } = authority;
      const work = prepared.map(({ pack, products }, index) =>
        Object.freeze({
          ...workAuthority,
          categoryCode: pack.categoryCode,
          attributeSetId: pack.attributeSetId,
          feedGroupId: matched.feedGroupIds[index],
          expiresAt: matched.expiresAt,
          products,
        })
      );
      // Work is only input for the independent one-shot dispatch gate.
      return !signal.aborted && Date.now() < matched.expiresAt
        ? Object.freeze(work)
        : null;
    },
  };
}
