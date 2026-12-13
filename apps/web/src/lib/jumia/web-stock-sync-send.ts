import 'server-only';
import { createJumiaDeadlineClock } from './jumia-deadline-clock';

type Scope = Readonly<{
  environment: 'staging' | 'production';
  merchantId: string;
  integrationId: string;
  shopId: string;
  marketplaceKey: string;
  connectionType: 'oauth' | 'self_authorization';
  grantRevision: string;
}>;
type BatchKey = Readonly<{ leaseId: string; batchId: string }>;
type Lease = BatchKey & Readonly<{ scope: Scope; expiresAt: number }>;
type Product = Readonly<{ sellerSku: string; id: string; stock: number }>;
type Mapping = Product & Readonly<{ mappingId: string }>;
type NewWork = Lease & Readonly<{ state: 'new'; mappings: readonly Mapping[] }>;
type Work =
  | NewWork
  | (Lease &
      Readonly<
        | { state: 'unknown'; attemptId: string }
        | { state: 'accepted'; attemptId: string; feedId: string }
      >);
type Proof = Lease &
  Readonly<{
    proofId: string;
    activeMarketplaceKeys: readonly string[];
  }>;
type PermitKey = BatchKey & Readonly<{ proofId: string; permitId: string }>;
type Permit = PermitKey & Readonly<{ expiresAt: number }>;
type Claim = PermitKey & Readonly<{ attemptId: string }>;
type Acceptance = BatchKey & Readonly<{ attemptId: string; feedId: string }>;
type Admission = Readonly<{ work: NewWork; proof: Proof; permit: Permit }>;

export type { Lease as JumiaStockLease, Mapping as JumiaStockLeaseMapping };
export { isUuid as isStockWorkUuid, snapshotMappings, snapshotScope };

/** Trusted scheduler adapters must recheck live authority at each boundary.
 * The immutable batch survives lease turnover; unknown is never loaded as new.
 * One physical POST may atomically consume its bound permit once, with no
 * redirects, fallback, automatic refresh, or retry in the transport. */
type Ports = Readonly<{
  loadLeaseWork: (signal: AbortSignal) => Promise<Work | null>;
  /** Provider-backed evidence, never inferred from a loaded integration. */
  proveSingleActiveMarketplace: (
    work: NewWork,
    signal: AbortSignal
  ) => Promise<Proof | null>;
  reserveStockPostPermit: (
    work: NewWork,
    proof: Proof,
    signal: AbortSignal
  ) => Promise<Permit | null>;
  /** CAS the selected scope, original mappings/payload, proof and permit into
   * durable unknown state before returning the one acknowledged attempt. */
  commitStockAttempt: (
    admission: Admission,
    signal: AbortSignal
  ) => Promise<Claim | null>;
  sendStockFeedOnce: (
    input: Admission & Readonly<{ claim: Claim; products: readonly Product[] }>,
    signal: AbortSignal
  ) => Promise<{ feedId: string } | null>;
  /** Record only against the same live lease and exact unknown attempt. */
  recordStockAcceptance: (
    work: NewWork,
    claim: Claim,
    feedId: string,
    signal: AbortSignal
  ) => Promise<Acceptance | null>;
}>;

const MAX_BATCH_ROWS = 100;
const MAX_KEY_BYTES = 256;
const MAX_LEASE_MS = 5 * 60_000;
const MAX_GRANT_REVISION = 9223372036854775807n;
function isUuid(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length === 36 &&
    value !== '00000000-0000-0000-0000-000000000000' &&
    /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(value)
  );
}
function isBoundedText(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length > 0 &&
    value.length <= MAX_KEY_BYTES &&
    value.trim().length > 0 &&
    !value.includes('\0') &&
    Buffer.byteLength(value, 'utf8') <= MAX_KEY_BYTES &&
    Buffer.from(value, 'utf8').toString('utf8') === value
  );
}

function isBoundedKey(value: unknown): value is string {
  return isBoundedText(value) && value.trim() === value;
}
function snapshotScope({
  environment,
  merchantId,
  integrationId,
  shopId,
  marketplaceKey,
  connectionType,
  grantRevision,
}: Scope): Scope | null {
  if (
    (environment !== 'staging' && environment !== 'production') ||
    !isUuid(merchantId) ||
    !isUuid(integrationId) ||
    !isBoundedKey(shopId) ||
    !isBoundedKey(marketplaceKey) ||
    [shopId, marketplaceKey].some((key) =>
      ['default', 'oauth'].includes(key.toLowerCase())
    ) ||
    (connectionType !== 'oauth' && connectionType !== 'self_authorization') ||
    typeof grantRevision !== 'string' ||
    !/^[1-9][0-9]{0,18}$/.test(grantRevision) ||
    BigInt(grantRevision) > MAX_GRANT_REVISION
  )
    return null;
  return Object.freeze({
    environment,
    merchantId,
    integrationId,
    shopId,
    marketplaceKey,
    connectionType,
    grantRevision,
  });
}

function snapshotMappings(
  input: readonly Mapping[]
): readonly Mapping[] | null {
  if (!Array.isArray(input) || !input.length || input.length > MAX_BATCH_ROWS)
    return null;
  const mappingIds = new Set<string>();
  const skus = new Set<string>();
  const mappings: Mapping[] = [];
  for (const row of input as readonly Mapping[]) {
    const { mappingId, sellerSku, id, stock } = row;
    if (
      !isUuid(mappingId) ||
      mappingIds.has(mappingId) ||
      !isBoundedText(sellerSku) ||
      skus.has(sellerSku) ||
      !isUuid(id) ||
      !Number.isSafeInteger(stock) ||
      stock < 0
    )
      return null;
    mappingIds.add(mappingId);
    skus.add(sellerSku);
    mappings.push(Object.freeze({ mappingId, sellerSku, id, stock }));
  }
  return Object.freeze(mappings);
}

function sameBatch(left: BatchKey, right: BatchKey): boolean {
  return left.leaseId === right.leaseId && left.batchId === right.batchId;
}

function proofFor(work: NewWork, result: Proof | null): Proof | null {
  if (!result) return null;
  const { leaseId, batchId, scope, proofId, expiresAt, activeMarketplaceKeys } =
    result;
  if (
    !sameBatch(work, { leaseId, batchId }) ||
    !Object.entries(work.scope).every(
      ([key, value]) => scope?.[key as keyof Scope] === value
    ) ||
    !isUuid(proofId) ||
    !Array.isArray(activeMarketplaceKeys) ||
    activeMarketplaceKeys.length !== 1 ||
    activeMarketplaceKeys[0] !== work.scope.marketplaceKey
  )
    return null;
  return Object.freeze({
    leaseId,
    batchId,
    scope: work.scope,
    proofId,
    expiresAt,
    activeMarketplaceKeys: Object.freeze([work.scope.marketplaceKey]),
  });
}

function permitFor(proof: Proof, result: Permit | null): Permit | null {
  if (!result) return null;
  const { leaseId, batchId, proofId, permitId, expiresAt } = result;
  if (
    !sameBatch(proof, { leaseId, batchId }) ||
    proofId !== proof.proofId ||
    !isUuid(permitId)
  )
    return null;
  return Object.freeze({ leaseId, batchId, proofId, permitId, expiresAt });
}

function claimFor(permit: Permit, result: Claim | null): Claim | null {
  if (!result) return null;
  const { leaseId, batchId, proofId, permitId, attemptId } = result;
  if (
    !sameBatch(permit, { leaseId, batchId }) ||
    proofId !== permit.proofId ||
    permitId !== permit.permitId ||
    !isUuid(attemptId)
  )
    return null;
  return Object.freeze({ leaseId, batchId, proofId, permitId, attemptId });
}

export async function runJumiaWebStockSend(
  ports: Ports,
  signal: AbortSignal
): Promise<'held' | 'accepted' | 'reconcile'> {
  const now = createJumiaDeadlineClock();
  const live = (deadline: number) =>
    !signal.aborted && Number.isSafeInteger(deadline) && now() < deadline;
  try {
    if (signal.aborted) return 'held';
    const loaded = await ports.loadLeaseWork(signal);
    if (signal.aborted || !loaded) return 'held';
    const { leaseId, batchId, expiresAt, state } = loaded;
    const scope = snapshotScope(loaded.scope);
    const observedAt = now();
    if (
      !scope ||
      !isUuid(leaseId) ||
      !isUuid(batchId) ||
      !Number.isSafeInteger(expiresAt) ||
      expiresAt <= observedAt ||
      expiresAt - observedAt > MAX_LEASE_MS
    )
      return 'held';
    if (state === 'accepted')
      return isUuid(loaded.attemptId) && isUuid(loaded.feedId)
        ? 'reconcile'
        : 'held';
    if (state !== 'new') return 'held';
    const mappings = snapshotMappings(loaded.mappings);
    if (!mappings || !live(expiresAt)) return 'held';
    const lease = { leaseId, batchId, expiresAt, scope };
    const work = Object.freeze({ ...lease, state, mappings });
    const proven = await ports.proveSingleActiveMarketplace(work, signal);
    if (!live(expiresAt)) return 'held';
    const proof = proofFor(work, proven);
    if (!proof || !Number.isSafeInteger(proof.expiresAt)) return 'held';
    const proveBy = Math.min(expiresAt, proof.expiresAt);
    if (!live(proveBy)) return 'held';
    const reserved = await ports.reserveStockPostPermit(work, proof, signal);
    if (!live(proveBy)) return 'held';
    const permit = permitFor(proof, reserved);
    if (!permit || !Number.isSafeInteger(permit.expiresAt)) return 'held';
    const sendBy = Math.min(proveBy, permit.expiresAt);
    if (!live(sendBy)) return 'held';
    const admission = Object.freeze({ work, proof, permit });
    const committed = await ports.commitStockAttempt(admission, signal);
    if (!live(sendBy)) return 'held';
    const claim = claimFor(permit, committed);
    if (!claim) return 'held';
    const products = Object.freeze(
      mappings.map(({ sellerSku, id, stock }) =>
        Object.freeze({ sellerSku, id, stock })
      )
    );
    if (!live(sendBy)) return 'held';
    const sent = await ports.sendStockFeedOnce(
      { ...admission, claim, products },
      signal
    );
    // Admission expiry cannot authorize a second send; the live lease can
    // still record a valid receipt from the already-admitted attempt.
    if (!live(expiresAt) || !sent || Reflect.ownKeys(sent).length !== 1)
      return 'held';
    const feedId = Object.getOwnPropertyDescriptor(sent, 'feedId')?.value;
    if (!isUuid(feedId) || !live(expiresAt)) return 'held';
    const recorded = await ports.recordStockAcceptance(
      work,
      claim,
      feedId,
      signal
    );
    return live(expiresAt) &&
      recorded &&
      sameBatch(work, recorded) &&
      recorded.attemptId === claim.attemptId &&
      recorded.feedId === feedId
      ? 'accepted'
      : 'held';
  } catch {
    // Do not undo a possibly committed attempt or infer a retry from any
    // exception. The authoritative store alone decides what is still new.
    return 'held';
  }
}
