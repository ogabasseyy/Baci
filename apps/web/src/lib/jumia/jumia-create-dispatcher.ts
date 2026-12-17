import 'server-only';
import { canonicalCreateProviderId } from '@/schemas/jumia/create-settlement-work';
import {
  type AcquireCreateSession,
  createJumiaCreateCommitStore,
} from './jumia-create-commit-store';
import {
  type JumiaCreatePreparationSelection,
  makeJumiaCreatePreparation,
} from './jumia-create-prepare';
import {
  type JumiaCreateCommitFrame,
  makeJumiaCreateProductTransport,
} from './jumia-create-product-transport';

type CredentialReader = Parameters<
  typeof makeJumiaCreateProductTransport
>[0]['getCredential'];

/** Disabled, server-only composition. No route, scheduler or production
 * credential/session issuer is installed. Only a trusted, canonical snapshot
 * may enter here. Recorded means receipt storage, never creation or QC. */
export function makeJumiaCreateDispatcher(
  acquire: AcquireCreateSession,
  credential: CredentialReader
) {
  const store = createJumiaCreateCommitStore(acquire);
  const prepare = makeJumiaCreatePreparation(store.finalize);
  return async (
    selection: JumiaCreatePreparationSelection,
    parent: AbortSignal
  ): Promise<'held' | 'recorded'> => {
    try {
      const signal = AbortSignal.any([parent, AbortSignal.timeout(30_000)]);
      const proof = selection.proofId;
      const groups = await prepare(selection, signal);
      if (!groups?.length || signal.aborted) return 'held';
      for (const group of groups) {
        const claimed: { frame?: JumiaCreateCommitFrame } = {};
        const dispatch = makeJumiaCreateProductTransport({
          async getCredential(target, bounded) {
            const value = await credential(target, bounded);
            return value?.proofId === proof &&
              Array.isArray(value.activeBusinessClientCodes)
              ? value
              : null;
          },
          async commit(input, bounded) {
            const granted = await store.commit(input, bounded);
            if (granted) claimed.frame = granted.frame;
            return granted;
          },
        });
        const response = await dispatch(group, signal);
        if (
          response.kind !== 'receipt' ||
          !claimed.frame ||
          claimed.frame.attemptId !== response.attemptId ||
          !canonicalCreateProviderId.safeParse(response.feedId).success ||
          signal.aborted
        )
          return 'held';
        if (
          (await store.record(claimed.frame, response.feedId, signal)) !== true
        )
          return 'held';
      }
      return 'recorded';
    } catch {
      // No retry: SQL keeps each committed attempt unknown until reconciliation.
      return 'held';
    }
  };
}
