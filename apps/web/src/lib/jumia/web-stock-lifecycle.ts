import 'server-only';
import { createJumiaDeadlineClock } from './jumia-deadline-clock';
import type { JumiaOperationalShopCredential } from './web-operational-shops-transport';
import { createJumiaWebStockAuthorizedReconciliation } from './web-stock-authorized-reconciliation';
import {
  type JumiaAcceptedStockReceipt,
  type JumiaStockDispatch,
  type JumiaStockLifecycleAuthority,
  type JumiaStockLifecycleSelection,
  type JumiaStockReconciliation,
  jumiaStockLifecycleShapes as shapes,
} from './web-stock-issued-work';
import { createJumiaWebStockLifecycleExecutor } from './web-stock-lifecycle-executor';
import { createJumiaWebStockPostTransport } from './web-stock-post-transport';
import { runJumiaWebStockSend } from './web-stock-sync-send';
import { type Identity, sameScope } from './web-stock-target-proof-shapes';

type CredentialBinding = Readonly<{
  scope: Identity['scope'];
  observationId: string;
  batchId: string;
  leaseId: string;
}> &
  Readonly<
    | { purpose: 'stock-dispatch'; proofId: string }
    | { purpose: 'stock-reconciliation'; attemptId: string; feedId: string }
  >;
type Ports = Readonly<{
  acquireSession: Parameters<typeof createJumiaWebStockLifecycleExecutor>[0];
  /** Read only the already-current bearer for this exact retained authority. */
  loadCredential: (
    binding: CredentialBinding,
    signal: AbortSignal
  ) => Promise<JumiaOperationalShopCredential | null>;
}>;

function projectScope({ scope, marketplace }: JumiaStockLifecycleSelection) {
  return Object.freeze({
    environment: scope.environment,
    merchantId: scope.merchantId,
    integrationId: scope.integrationId,
    shopId: scope.shopId,
    connectionType: scope.connectionType,
    grantRevision: scope.grantRevision,
    marketplaceKey: marketplace.marketplaceKey,
  });
}

function sameMember(selected: JumiaStockLifecycleSelection, value: unknown) {
  const row = shapes.mapping.safeParse(value);
  return (
    row.success &&
    row.data.mappingId === selected.mappingId &&
    row.data.sellerSku === selected.sellerSku
  );
}

function boundedSignal(signal: AbortSignal, remaining: number) {
  return AbortSignal.any([
    signal,
    AbortSignal.timeout(Math.max(0, Math.ceil(remaining))),
  ]);
}

function retained(input: JumiaStockLifecycleAuthority, signal: AbortSignal) {
  if (signal.aborted) return null;
  const parsed = shapes.sealed.safeParse(input);
  if (!parsed.success) return null;
  const { selected, observation } = parsed.data;
  const now = createJumiaDeadlineClock();
  if (observation.observedAt > now() || observation.expiresAt <= now())
    return null;
  Object.freeze(selected.scope);
  return {
    selected,
    observation,
    now,
    scope: projectScope(selected),
    binding: { observationId: observation.leaseId, scope: selected.scope },
    signal: boundedSignal(signal, observation.expiresAt - now()),
  };
}

/** Dormant owner-side composition. No acquisition implementation, credential
 * provision, registration, dispatch schedule, or HTTP handler lives here. */
export function createJumiaWebStockLifecycle({
  acquireSession,
  loadCredential,
}: Ports) {
  const store = createJumiaWebStockLifecycleExecutor(acquireSession);
  async function currentCredential(
    binding: CredentialBinding,
    signal: AbortSignal
  ) {
    if (signal.aborted) return null;
    const aborted = Promise.withResolvers<null>();
    const hold = () => aborted.resolve(null);
    signal.addEventListener('abort', hold, { once: true });
    try {
      const result = await Promise.race([
        loadCredential(Object.freeze(binding), signal),
        aborted.promise,
      ]);
      if (signal.aborted || !result || !sameScope(binding.scope, result.scope))
        return null;
      return {
        accessToken: result.accessToken,
        tokenExpiresAt: result.tokenExpiresAt,
      };
    } finally {
      signal.removeEventListener('abort', hold);
    }
  }

  return Object.freeze({
    async sendIssued(
      input: JumiaStockDispatch,
      signal: AbortSignal
    ): Promise<JumiaAcceptedStockReceipt | null> {
      try {
        const retain = retained(input, signal);
        const issuance = shapes.issued.safeParse(input.issued);
        if (!retain || !issuance.success) return null;
        const { selected, observation, binding, scope, now } = retain;
        const { batchId, proofId, proofExpiresAt } = issuance.data;
        if (proofExpiresAt <= now() || proofExpiresAt > observation.expiresAt)
          return null;
        const sendSignal = boundedSignal(retain.signal, proofExpiresAt - now());
        const proofLive = () => !sendSignal.aborted && now() < proofExpiresAt;
        const loaded = await store.loadIssued(
          { ...binding, batchId, proofId, mappingId: selected.mappingId },
          sendSignal
        );
        const projection = shapes.projected.safeParse(loaded?.value);
        if (!projection.success || !proofLive()) return null;
        const row = projection.data;
        const authorityId =
          binding.scope.connectionType === 'oauth'
            ? binding.scope.familyId
            : binding.scope.authorizationId;
        if (
          row.batchId !== batchId ||
          row.proofId !== proofId ||
          row.authorityId !== authorityId ||
          row.proofExpiresAt !== proofExpiresAt ||
          row.expiresAt !== proofExpiresAt + 30_000 ||
          !Object.entries(scope).every(
            ([key, value]) => row.scope[key as keyof typeof scope] === value
          ) ||
          !sameMember(selected, row.mappings[0])
        )
          return null;
        const { leaseId, expiresAt, state, mappings } = row;
        const work = { batchId, leaseId, expiresAt, state, scope, mappings };
        const proof = {
          batchId,
          leaseId,
          proofId,
          scope,
          expiresAt: proofExpiresAt,
          activeMarketplaceKeys: [scope.marketplaceKey],
        };
        const wire = createJumiaWebStockPostTransport({
          canDispatch: proofLive,
          commitExactFrame(frame, signal) {
            return proofLive()
              ? store.commitExactFrame(
                  frame,
                  AbortSignal.any([signal, sendSignal])
                )
              : Promise.resolve(null);
          },
          async loadCredential(_, __, signal) {
            const result = await currentCredential(
              {
                ...binding,
                purpose: 'stock-dispatch',
                batchId,
                leaseId,
                proofId,
              },
              AbortSignal.any([signal, sendSignal])
            );
            return result && { ...result, scope, authorityId };
          },
        });
        const dispatchSignal = boundedSignal(signal, expiresAt - now());
        let accepted: JumiaAcceptedStockReceipt | null = null;
        const result = await runJumiaWebStockSend(
          {
            loadLeaseWork: async () => work,
            proveSingleActiveMarketplace: async () => proof,
            ...wire,
            sendStockFeedOnce(input, signal) {
              // Use the pre-projection clock at dispatch, but do not apply
              // the proof's expiry to the in-flight response or acceptance.
              return proofLive()
                ? wire.sendStockFeedOnce(input, signal)
                : Promise.resolve(null);
            },
            async recordStockAcceptance(_, { attemptId }, feedId, signal) {
              const exact = { batchId, leaseId, attemptId, feedId };
              const receipt = await store.recordAcceptance(exact, signal);
              if (receipt?.value !== true) return null;
              accepted = Object.freeze({
                status: 'accepted',
                batchId,
                attemptId,
                feedId,
                observationId: observation.leaseId,
              });
              return exact;
            },
          },
          dispatchSignal
        );
        return result === 'accepted' ? accepted : null;
      } catch {
        return null;
      }
    },

    async reconcileAccepted(
      input: JumiaStockReconciliation,
      caller: AbortSignal
    ): Promise<'held' | 'settled'> {
      try {
        const retain = retained(input, caller);
        const receipt = shapes.accepted.safeParse(input.accepted);
        const previous = shapes.uuid
          .nullable()
          .safeParse(input.previousLeaseId);
        if (!retain || !receipt.success || !previous.success) return 'held';
        const { observation, selected, binding, scope, signal } = retain;
        const { batchId, attemptId, feedId, observationId } = receipt.data;
        if (observationId === observation.leaseId) return 'held';
        const open = await store.openReconciliation(
          {
            ...binding,
            batchId,
            attemptId,
            feedId,
            mappingId: selected.mappingId,
            sellerSku: selected.sellerSku,
            previousLeaseId: previous.data,
          },
          signal
        );
        const lease = shapes.uuid.safeParse(open?.value);
        if (!lease.success || signal.aborted) return 'held';
        const leaseId = lease.data;
        const reconcile = createJumiaWebStockAuthorizedReconciliation({
          selected: {
            state: 'accepted',
            leaseId,
            batchId,
            attemptId,
            feedId,
            expiresAt: observation.expiresAt,
            scope,
          },
          executor: {
            settle_authorized_feed: store.settle_authorized_feed,
            async load_feed_reconciliation(args, signal) {
              const work = await store.load_feed_reconciliation(args, signal);
              if (!work || typeof work !== 'object') return null;
              const mappings: unknown = Object.getOwnPropertyDescriptor(
                work,
                'mappings'
              )?.value;
              return Array.isArray(mappings) &&
                mappings.length === 1 &&
                sameMember(selected, mappings[0])
                ? work
                : null;
            },
          },
          async loadCredential(work, signal) {
            const result = await currentCredential(
              {
                ...binding,
                purpose: 'stock-reconciliation',
                batchId,
                leaseId,
                attemptId,
                feedId,
              },
              signal
            );
            return result && { ...work, ...result };
          },
        });
        return await reconcile(signal);
      } catch {
        return 'held';
      }
    },
  });
}
