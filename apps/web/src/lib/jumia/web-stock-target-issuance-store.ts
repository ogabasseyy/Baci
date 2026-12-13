import 'server-only';
import { z } from 'zod';
import { createJumiaDeadlineClock } from './jumia-deadline-clock';
import type {
  JumiaOperationalShopCredential,
  readJumiaOperationalShops,
} from './web-operational-shops-transport';
import { readJumiaStockTargetCorrelation } from './web-stock-target-proof';
import {
  type Identity,
  lookup,
  sameScope,
} from './web-stock-target-proof-shapes';

type Observation = NonNullable<
  Awaited<ReturnType<typeof readJumiaOperationalShops>>
>;
type Evidence = NonNullable<
  Awaited<ReturnType<typeof readJumiaStockTargetCorrelation>>
>;
type Selection = Readonly<{
  mappingId: string;
  observationId: Identity['observationId'];
  scope: Readonly<Identity['scope']>;
  marketplace: Readonly<Identity['marketplace']>;
  sellerSku: Identity['sellerSku'];
}>;

export type JumiaStockTargetIssuanceStore = Readonly<{
  open_stock_target_lookup: (
    input: Readonly<{
      p_observation: Selection['observationId'];
      p_scope: Selection['scope'];
      p_mapping: Selection['mappingId'];
    }>,
    signal: AbortSignal
  ) => Promise<unknown>;
  issue_stock_target_batch: (
    input: Readonly<{ p_evidence: Evidence }>,
    signal: AbortSignal
  ) => Promise<unknown>;
}>;

type Input = Readonly<{
  selected: Selection &
    Readonly<{ isCurrent: (selection: Selection) => boolean }>;
  observation: Observation;
  store: JumiaStockTargetIssuanceStore;
  loadCredential: (
    permit: Identity,
    signal: AbortSignal
  ) => Promise<JumiaOperationalShopCredential | null>;
  signal: AbortSignal;
}>;
type Issued = Readonly<{
  status: 'issued';
  batchId: string;
  proofId: string;
  proofExpiresAt: number;
}>;

const {
  lookupId: uuid,
  scope,
  observationId,
  marketplace,
  sellerSku,
  expiresAt,
} = lookup.shape;
const selectionShape = z.strictObject({
  mappingId: uuid,
  observationId,
  scope,
  marketplace,
  sellerSku,
});
const observationShape = z.strictObject({
  leaseId: observationId,
  scope,
  shopId: uuid,
  orderCountries: z.tuple([marketplace.shape.countryCode]),
  stockMarketplace: marketplace,
  observedAt: z.int().positive(),
  expiresAt,
});
const committedOpen = z.strictObject({
  status: z.literal('committed'),
  value: lookup,
});
const committedIssue = z.strictObject({
  status: z.literal('committed'),
  value: z.strictObject({
    status: z.literal('provisional'),
    batchId: uuid,
    leaseId: uuid,
    proofId: uuid,
    authorityId: uuid,
    scope,
    proofExpiresAt: expiresAt,
    expiresAt,
    frameSha256: z.string().regex(/^[0-9a-f]{64}$/u),
  }),
});
const MAX_OBSERVATION_MS = 10_000;
const SQL_LEASE_TAIL_MS = 30_000;

function sameMarket(
  expected: Selection['marketplace'],
  other: Selection['marketplace']
) {
  return (
    expected.marketplaceKey === other.marketplaceKey &&
    expected.countryCode === other.countryCode
  );
}

function sameTarget(expected: Selection, other: Identity) {
  return (
    expected.observationId === other.observationId &&
    expected.sellerSku === other.sellerSku &&
    sameScope(expected.scope, other.scope) &&
    sameMarket(expected.marketplace, other.marketplace)
  );
}

/** Owner-side source issuance only. Each exact SQL adapter method may wrap its
 * raw return value in a committed envelope *after* confirming durable COMMIT.
 * Neither an indeterminate acknowledgement nor this summary authorizes a POST. */
export async function issueJumiaStockTargetBatch({
  selected,
  observation,
  store,
  loadCredential,
  signal: caller,
}: Input): Promise<Issued | null> {
  const now = createJumiaDeadlineClock();
  const timeout = new AbortController();
  const signal = AbortSignal.any([caller, timeout.signal]);
  const interrupted = Promise.withResolvers<null>();
  const interrupt = () => interrupted.resolve(null);
  let deadline = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const setDeadline = (at: number) => {
    deadline = at;
    clearTimeout(timer);
    const remaining = at - now();
    if (!(remaining > 0)) timeout.abort();
    else timer = setTimeout(() => timeout.abort(), Math.ceil(remaining));
  };
  const live = () => !signal.aborted && now() < deadline;

  async function run(): Promise<Issued | null> {
    if (signal.aborted) return null;
    const { isCurrent, ...requested } = selected;
    const parsed = selectionShape.safeParse(requested);
    const observed = observationShape.safeParse(observation);
    if (!parsed.success || !observed.success || typeof isCurrent !== 'function')
      return null;
    const target = Object.freeze(parsed.data);
    Object.freeze(target.scope);
    Object.freeze(target.marketplace);
    const seal = Object.freeze(observed.data);
    Object.freeze(seal.scope);
    Object.freeze(seal.stockMarketplace);
    Object.freeze(seal.orderCountries);
    if (
      seal.leaseId !== target.observationId ||
      seal.shopId !== target.scope.shopId ||
      !sameScope(target.scope, seal.scope) ||
      !sameMarket(target.marketplace, seal.stockMarketplace) ||
      seal.orderCountries[0] !== target.marketplace.countryCode ||
      (target.scope.connectionType === 'self_authorization' &&
        !sameMarket(target.marketplace, target.scope)) ||
      seal.observedAt > now() ||
      seal.expiresAt <= seal.observedAt ||
      seal.expiresAt - seal.observedAt > MAX_OBSERVATION_MS
    )
      return null;

    setDeadline(seal.expiresAt);
    const current = () => live() && isCurrent(target) === true && live();
    if (!current()) return null;
    const opened = committedOpen.safeParse(
      await store.open_stock_target_lookup(
        Object.freeze({
          p_observation: target.observationId,
          p_scope: target.scope,
          p_mapping: target.mappingId,
        }),
        signal
      )
    );
    if (!opened.success || !current()) return null;
    const permit = Object.freeze(opened.data.value);
    Object.freeze(permit.scope);
    Object.freeze(permit.marketplace);
    if (
      !sameTarget(target, permit) ||
      permit.lookupId === target.observationId ||
      permit.expiresAt > deadline
    )
      return null;

    setDeadline(permit.expiresAt);
    if (!current()) return null;
    const credential = await loadCredential(permit, signal);
    if (!credential || !current() || !sameScope(permit.scope, credential.scope))
      return null;
    const { tokenExpiresAt, accessToken } = credential;
    if (!expiresAt.safeParse(tokenExpiresAt).success) return null;
    setDeadline(Math.min(deadline, tokenExpiresAt));
    if (!current()) return null;
    const evidence = await readJumiaStockTargetCorrelation({
      selection: {
        ...permit,
        isCurrent: (identity) =>
          current() &&
          identity.lookupId === permit.lookupId &&
          identity.expiresAt === permit.expiresAt &&
          sameTarget(target, identity) &&
          live(),
      },
      credential: Object.freeze({
        scope: permit.scope,
        tokenExpiresAt,
        accessToken,
      }),
      observation: seal,
      signal,
    });
    if (
      !evidence ||
      evidence.lookupId !== permit.lookupId ||
      evidence.expiresAt !== deadline ||
      !current()
    )
      return null;
    const result = committedIssue.safeParse(
      await store.issue_stock_target_batch(
        Object.freeze({ p_evidence: evidence }),
        signal
      )
    );
    if (!result.success || !current()) return null;
    const receipt = result.data.value;
    const grant =
      permit.scope.connectionType === 'oauth'
        ? permit.scope.familyId
        : permit.scope.authorizationId;
    // 187000 binds the concrete market (also for OAuth) to proofId at open.
    // The raw issue result returns that proofId and the full grant, not a new market.
    if (
      receipt.proofId !== permit.lookupId ||
      receipt.authorityId !== grant ||
      !sameScope(permit.scope, receipt.scope) ||
      new Set([receipt.batchId, receipt.leaseId, receipt.proofId]).size !== 3 ||
      receipt.proofExpiresAt !== evidence.expiresAt ||
      receipt.expiresAt !== evidence.expiresAt + SQL_LEASE_TAIL_MS ||
      !live()
    )
      return null;
    return Object.freeze({
      status: 'issued',
      batchId: receipt.batchId,
      proofId: receipt.proofId,
      proofExpiresAt: receipt.proofExpiresAt,
    });
  }

  signal.addEventListener('abort', interrupt, { once: true });
  try {
    // The driver can ignore abort; late continuations never authorize the
    // next effect, and this caller does not wait for uncertain settlement.
    const result = await Promise.race([run(), interrupted.promise]);
    return result && live() ? result : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', interrupt);
    timeout.abort();
  }
}
