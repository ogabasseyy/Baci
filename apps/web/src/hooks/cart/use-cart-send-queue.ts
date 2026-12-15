'use client';

import type { CartErrorCode, CartSnapshot } from '@baci/shared/cart';
import { useEffect } from 'react';
import { reportCartCookieStorageFailure } from './cart-cookie-storage-failure';
import { isCartCookieEpochCurrent } from './cart-cross-tab-lock';
import { createExperienceQueueObserver } from './experience-queue-observer';
import {
  reconcileSharedCartCommand,
  resumeSantaCartCleanup,
} from './reconcile-shared-cart-command';
import { createSentSantaRecovery } from './santa-offer-add';
import {
  fetchSharedCartSnapshot,
  sendSharedCartCommand,
} from './shared-cart-client';
import { MAX_CONFLICT_ATTEMPTS } from './shared-cart-display';
import {
  backoffMs,
  buildCommand,
  jittered,
  MAX_AUTO_RETRIES,
  RETRY_BASE_MS,
} from './shared-cart-hook-support';
import type { createCartProvisioning } from './shared-cart-provisioning';
import { isTerminalCart, settleDroppedImportOps } from './shared-cart-queue';
import type { createCartSnapshotActions } from './shared-cart-snapshots';
import { useCartDisplayCache } from './use-cart-display-cache';
import type { SharedCartRuntime } from './use-shared-cart-runtime';
import { verifiedCartJournal } from './verified-cart-journal';

export function useCartSendQueue(
  context: SharedCartRuntime &
    Pick<ReturnType<typeof createCartSnapshotActions>, 'hydrateMissing'> &
    Pick<
      ReturnType<typeof createCartProvisioning>,
      'ensureCart' | 'finishImportOp'
    >
) {
  const {
    bindingPending,
    enabled,
    state,
    dispatch,
    linkPhase,
    stateRef,
    generationRef,
    importOpIdsRef,
    optionsRef,
    ensureCart,
    finishImportOp,
    experienceEntriesRef,
  } = context;
  // biome-ignore lint/correctness/useExhaustiveDependencies: ensureCart and finishImportOp close over refs and stable dispatch only; the queue state drives re-runs.
  useEffect(() => {
    if (!enabled || bindingPending || linkPhase !== 'ready') return;
    const generation = context.sessionGeneration;
    settleDroppedImportOps(importOpIdsRef.current, state, generation, dispatch);
    const head = state.queue[0];
    if (head?.state !== 'queued' || head?.blockedOnTempId) return;
    const cookieEpoch = context.cookieEpochRef.current?.value;
    async function send(): Promise<void> {
      if (generationRef.current !== generation) return;
      if (
        reportCartCookieStorageFailure(dispatch, generation, head.operationId)
      )
        return;
      if (
        !isCartCookieEpochCurrent(
          context.cookieEpochRef.current?.value,
          context.merchantSlug
        )
      )
        return;
      const current = stateRef.current;
      const pending = current.queue.find(
        (entry) => entry.operationId === head.operationId
      );
      if (pending?.state !== 'queued') return;
      const cleanup = resumeSantaCartCleanup(context, generation, pending);
      if (cleanup) return cleanup;
      const fetchSnapshot = () =>
        fetchSharedCartSnapshot(undefined, optionsRef.current.merchantSlug);
      const santa = createSentSantaRecovery({
        cookieEpoch,
        dispatch,
        entry: pending,
        fetchSnapshot,
        generation,
        generationRef,
        merchantSlug: context.merchantSlug,
      });
      const failCommand = (
        code: CartErrorCode,
        retryable: boolean,
        santaSent?: ReturnType<typeof santa.getSent>,
        recovery?: 'unconfirmed'
      ) => {
        dispatch({
          code,
          generation,
          operationId: pending.operationId,
          retryable,
          santaSent,
          type: 'command/failed',
        });
        if (!retryable) {
          verifiedCartJournal(context).clear(pending.operationId);
          santa.reject(recovery);
          finishImportOp(pending.operationId, { code, ok: false });
        }
      };
      const experience = experienceEntriesRef?.current.get(pending.operationId);
      const observer = createExperienceQueueObserver(experience, {
        generation,
        operationId: pending.operationId,
        isCurrent: () => generationRef.current === generation,
        dispatch,
      });
      if (!observer.admit()) return;
      if (
        !current.cartId ||
        !current.confirmed ||
        isTerminalCart(current.confirmed)
      ) {
        const ensured = await ensureCart();
        if (!observer.admit()) return;
        if (generationRef.current !== generation || ensured === null) return;
        if (!ensured.ok) {
          if (!ensured.retryable) {
            experience?.deny();
          }
          failCommand(ensured.code, ensured.retryable);
          return;
        }
        return;
      }
      if (experience && !(await observer.prepare(current.confirmed))) return;
      const sentSanta = santa.getSent(current.confirmed);
      const recovered =
        pending.intent.kind === 'add' && pending.intent.recovered;
      const command =
        sentSanta?.envelope.command ??
        experience?.envelope?.command ??
        buildCommand(pending.intent, current);
      if (!command) {
        if (
          (pending.intent.kind === 'set_quantity' ||
            pending.intent.kind === 'remove') &&
          pending.intent.target.kind === 'identity' &&
          current.importStatus === 'pending'
        ) {
          return;
        }
        failCommand('not_found', false);
        return;
      }
      const adoptIfTerminal = async (): Promise<boolean> => {
        const fresh = await fetchSnapshot();
        if (generationRef.current !== generation) return true;
        if (!fresh.ok || !isTerminalCart(fresh.snapshot)) return false;
        dispatch({
          generation,
          snapshot: fresh.snapshot,
          type: 'snapshot/polled',
        });
        return true;
      };
      dispatch({
        generation,
        operationId: pending.operationId,
        type: 'command/sending',
      });
      // Keep the barrier ahead of completion cleanup so finished carts adopt.
      if (pending.intent.kind === 'clear' && (await adoptIfTerminal())) return;
      if (!isCartCookieEpochCurrent(cookieEpoch, context.merchantSlug)) {
        if (experience) observer.cancel?.();
        return;
      }
      if (
        sentSanta &&
        !(await santa.prepareReplay(sentSanta, current.confirmed, failCommand))
      )
        return;
      const before = sentSanta?.before ?? current.confirmed;
      const envelope = sentSanta?.envelope ??
        experience?.envelope ?? {
          command,
          expectedVersion:
            pending.intent.kind === 'replace'
              ? pending.intent.expectedVersion
              : current.confirmed.version,
          operationId: pending.operationId,
        };
      const journal =
        pending.intent.kind === 'add' ? verifiedCartJournal(context) : null;
      const recordConflict = (snapshot: CartSnapshot) => {
        if (pending.attempts >= MAX_CONFLICT_ATTEMPTS)
          journal?.clear(pending.operationId);
        else journal?.conflict(pending.operationId, before, snapshot);
        dispatch({
          generation,
          operationId: pending.operationId,
          snapshot,
          type: 'command/conflict',
        });
        if (pending.attempts + 1 > MAX_CONFLICT_ATTEMPTS) santa.reject();
      };
      journal?.bind(pending.operationId, before);
      if (recovered && !journal?.canRecover(pending.operationId, before)) {
        failCommand('refresh_required', false);
        return;
      }
      santa.beforeSend(before, envelope, Boolean(experience));
      const result = await (experience
        ? sendSharedCartCommand(
            envelope,
            optionsRef.current.merchantSlug,
            experience.policy
          )
        : sendSharedCartCommand(envelope, optionsRef.current.merchantSlug));
      if (result.ok) journal?.clear(pending.operationId);
      if (!observer.finish(result)) return;
      if (generationRef.current !== generation) return;
      if (result.ok) {
        await reconcileSharedCartCommand(
          context,
          generation,
          cookieEpoch,
          pending,
          before,
          result.snapshot
        );
        return;
      }
      if (result.code === 'cart_locked' && (await adoptIfTerminal())) return;
      if (result.code === 'version_conflict') {
        if (recovered || pending.intent.kind === 'replace') {
          if (result.snapshot)
            dispatch({
              generation,
              snapshot: result.snapshot,
              type: 'snapshot/polled',
            });
          failCommand('refresh_required', false);
          return;
        }
        if (result.snapshot) {
          recordConflict(result.snapshot);
          return;
        }
        const fresh = await fetchSnapshot();
        if (generationRef.current !== generation) return;
        if (fresh.ok) {
          recordConflict(fresh.snapshot);
        } else {
          failCommand(fresh.code, fresh.retryable);
        }
        return;
      }
      failCommand(
        result.code,
        result.retryable,
        santa.retain(before, envelope, result.retryable, Boolean(experience))
      );
    }
    void send();
  }, [bindingPending, enabled, linkPhase, context.sessionGeneration, state]);
  useEffect(() => {
    if (!enabled || bindingPending) return;
    const generation = context.sessionGeneration;
    const failed = state.queue.find((entry) => entry.state === 'failed');
    if (!failed || failed.attempts >= MAX_AUTO_RETRIES) return;
    const timer = setTimeout(
      () => {
        if (generationRef.current !== generation) return;
        dispatch({
          generation,
          operationId: failed.operationId,
          type: 'command/retry',
        });
      },
      jittered(backoffMs(RETRY_BASE_MS, failed.attempts))
    );
    return () => clearTimeout(timer);
  }, [
    bindingPending,
    enabled,
    context.sessionGeneration,
    state.queue,
    generationRef.current,
    dispatch,
  ]);
  useCartDisplayCache(context);
}
