import 'server-only';
import { isDeepStrictEqual } from 'node:util';
import {
  createSettlementWorkSchema,
  type JumiaCreateCatalogWitness,
  type JumiaCreateCheckpoint,
  type JumiaCreateSettlementWork,
  MAX_CREATE_CATALOG_READS,
  MAX_CREATE_FEED_READS,
} from '@/schemas/jumia/create-settlement-work';
import { decideCreateSettlement } from './jumia-create-settlement-transition';
import { createJumiaDeadlineClock } from './jumia-deadline-clock';

export { initialJumiaCreateCheckpoint } from './jumia-create-settlement-state';
export type { JumiaCreateCheckpoint, JumiaCreateSettlementWork };

export type JumiaCreateSettlementRead =
  | Readonly<{ kind: 'feed' }>
  | Readonly<{ kind: 'catalog'; sellerSku: string; cursor: string | null }>;

export type JumiaCreateSettlementFrame = Readonly<{
  work: JumiaCreateSettlementWork;
  read: JumiaCreateSettlementRead;
}>;

export type JumiaCreateSettlementReading = Readonly<{
  status: number;
  hasContentRange: boolean;
  complete: boolean;
  body: unknown;
}>;

/** Narrow, faithful projection of one exact complete response. No provider
 * author, report URL, business messages, arbitrary fields or inferred rows. */
export type JumiaCreateSettlementEvidence =
  | Readonly<{
      kind: 'feed';
      feedId: string;
      feedType: 'ProductCreate';
      feedSource: 'API';
      status: 'COMPLETED' | 'FAILED';
      total: number;
      completed: number;
      failed: number;
      rows: readonly Readonly<{
        sellerSku: string;
        status: 'COMPLETED' | 'FAILED';
        productId: string | null;
      }>[];
    }>
  | Readonly<{
      /** A validated in-shop census without authority to qualify this SKU. */
      kind: 'catalog-hold';
      shopId: string;
      reason: 'catalog-conflict' | 'catalog-incomplete';
      productIds: readonly string[];
      witnesses: readonly JumiaCreateCatalogWitness[];
    }>
  | Readonly<{
      kind: 'catalog';
      nextToken: string | null;
      /** All canonical row identities on the current page, even nonmatches. */
      productIds: readonly string[];
      variationIds: readonly string[];
      witnesses: readonly JumiaCreateCatalogWitness[];
      rows: readonly Readonly<{
        shopId: string;
        sellerSku: string;
        parentSku: string;
        variation: string;
        productId: string;
        variationId: string;
        businessClientCode: string;
        countryCode: 'NG';
      }>[];
    }>;

export type JumiaCreateSettlementPorts = Readonly<{
  /** Private storage read, not caller evidence. A receipt can only be bound to
   * the committed create attempt that returned it, never nominated from history. */
  load: (signal: AbortSignal) => Promise<unknown>;
  /** Atomically recheck original identity, generation, exact current checkpoint
   * revision and live auth; charge scoped quota and increment revision and spent
   * by one before acknowledging the reserved work. A lost ack spends the read
   * budget without granting a wire request. The returned one-shot consume must
   * still fence this exact reservation immediately at the GET edge. */
  reserveRead: (
    work: JumiaCreateSettlementWork,
    read: JumiaCreateSettlementRead,
    signal: AbortSignal
  ) => Promise<{
    frame: JumiaCreateSettlementFrame;
    consume: () => boolean;
  } | null>;
  /** Exactly one GET /feeds/{originalFeedId} or GET /catalog/products with the
   * exact sellerSku, shopId and opaque token (if present). Bind the same live
   * original destination credential and permit, fixed origin, no redirects,
   * caches or retries. Only bounded duplicate-key-free JSON proven through EOF
   * can be success. The adapter must enforce deadline and signal. */
  readOnce: (
    frame: JumiaCreateSettlementFrame,
    signal: AbortSignal
  ) => Promise<JumiaCreateSettlementReading>;
  /** Atomic CAS on the exact original attempt/scope, generation and expected
   * checkpoint revision. On success only, persist the sanitized checkpoint and
   * echo the new revision with the exact identity. Positive progress must
   * additionally check normalized evidence against the reserved read and
   * existing state. Without new evidence only hold the current item; upon
   * finishing, existing matched siblings may be promoted by independently
   * deriving their exact identities and checking conflicts from the durable
   * already-proven checkpoint. Never infer a match or rejection for a pending
   * item from lack of evidence. No reservation may be released or mapping
   * written from pending/matched/unresolved rows. */
  save: (
    expected: JumiaCreateSettlementWork,
    checkpoint: JumiaCreateCheckpoint,
    signal: AbortSignal,
    evidence?: JumiaCreateSettlementEvidence
  ) => Promise<
    | (Pick<
        JumiaCreateSettlementWork,
        'attemptId' | 'feedId' | 'generation'
      > & {
        revision: number;
      })
    | null
  >;
}>;

const MAX_LEASE_MS = 5 * 60_000;
const MAX_STEP_MS = 30_000;

function seal<T>(value: T): T {
  if (value && typeof value === 'object') {
    for (const child of Object.values(value)) seal(child);
    Object.freeze(value);
  }
  return value;
}

/** One checkpoint step, never a product mutation. 'finished' stops this
 * generation; unresolved outcomes remain held and cannot authorize replay. */
export async function reconcileJumiaCreateStep(
  ports: JumiaCreateSettlementPorts,
  signal: AbortSignal
): Promise<'held' | 'progressed' | 'finished'> {
  const now = createJumiaDeadlineClock();
  const deadline = now() + MAX_STEP_MS;
  try {
    if (signal.aborted) return 'held';
    const stepSignal = AbortSignal.any([
      signal,
      AbortSignal.timeout(MAX_STEP_MS),
    ]);
    const parsed = createSettlementWorkSchema.safeParse(
      await ports.load(stepSignal)
    );
    if (!parsed.success) return 'held';
    let work = seal(parsed.data);
    const { attemptId, feedId, generation, expiresAt } = work;
    const live = () =>
      !stepSignal.aborted && now() < Math.min(deadline, expiresAt);
    const budget = Math.ceil(Math.min(deadline, expiresAt) - now());
    if (!live() || expiresAt - now() > MAX_LEASE_MS || budget <= 0)
      return 'held';
    const scopedSignal = AbortSignal.any([
      stepSignal,
      AbortSignal.timeout(budget),
    ]);
    const open = () => !scopedSignal.aborted && live();

    const checkpoint = work.checkpoint;
    if (checkpoint.stage === 'finished') return 'finished';
    const maxReads =
      checkpoint.stage === 'feed'
        ? MAX_CREATE_FEED_READS
        : MAX_CREATE_CATALOG_READS;
    let reading: JumiaCreateSettlementReading | undefined;
    if (checkpoint.spent < maxReads) {
      const pending =
        checkpoint.stage === 'catalog'
          ? checkpoint.rows.find((row) => row.kind === 'pending')
          : undefined;
      if (checkpoint.stage === 'catalog' && !pending) return 'held';
      const read = seal<JumiaCreateSettlementRead>(
        pending && checkpoint.stage === 'catalog'
          ? {
              kind: 'catalog',
              sellerSku: pending.sellerSku,
              cursor: checkpoint.tokens.at(-1) ?? null,
            }
          : { kind: 'feed' }
      );
      if (!open()) return 'held';
      const reservation = await ports.reserveRead(work, read, scopedSignal);
      const expected = {
        work: {
          ...work,
          checkpoint: {
            ...checkpoint,
            spent: checkpoint.spent + 1,
            revision: checkpoint.revision + 1,
          },
        },
        read,
      };
      if (
        !reservation ||
        !open() ||
        !isDeepStrictEqual(reservation.frame, expected)
      )
        return 'held';
      const frame = seal(reservation.frame);
      if (reservation.consume() !== true || !open()) return 'held';
      work = frame.work;
      reading = await ports.readOnce(frame, scopedSignal);
      if (!reading || !open()) return 'held';
    }

    const decision = decideCreateSettlement(work, reading);
    if (!decision || !open()) return 'held';
    const next = seal(decision.checkpoint);
    const confirmed = await ports.save(
      work,
      next,
      scopedSignal,
      seal(decision.evidence)
    );
    if (
      !open() ||
      confirmed?.attemptId !== attemptId ||
      confirmed.feedId !== feedId ||
      confirmed.generation !== generation ||
      confirmed.revision !== next.revision
    )
      return 'held';
    return next.stage === 'finished' ? 'finished' : 'progressed';
  } catch {
    // A lost acknowledgment provides no in-memory authority. The next step
    // reloads the durable generation and checkpoint and cannot replay a POST.
    return 'held';
  }
}
