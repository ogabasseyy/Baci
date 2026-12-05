'use client';

import type { CartErrorCode } from '@baci/shared/cart';
import { useEffect } from 'react';
import { reportCartCookieStorageFailure } from './cart-cookie-storage-failure';
import { isCartCookieEpochCurrent } from './cart-cross-tab-lock';
import { createExperienceQueueObserver } from './experience-queue-observer';
import {
  reconcileSharedCartCommand,
  resumeSantaCartCleanup,
} from './reconcile-shared-cart-command';
import {
  fetchSharedCartSnapshot,
  sendSharedCartCommand,
} from './shared-cart-client';
import {
  backoffMs,
  buildCommand,
  jittered,
  MAX_AUTO_RETRIES,
  RETRY_BASE_MS,
} from './shared-cart-hook-support';
import type { createCartProvisioning } from './shared-cart-provisioning';
import { isTerminalCart } from './shared-cart-queue';
import type { createCartSnapshotActions } from './shared-cart-snapshots';
import { useCartDisplayCache } from './use-cart-display-cache';
import type { SharedCartRuntime } from './use-shared-cart-runtime';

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
    sessionGeneration,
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
    const generation = sessionGeneration;
    // Settle import operations already removed by the reducer.
    if (importOpIdsRef.current.size > 0) {
      const queued = new Set(state.queue.map((entry) => entry.operationId));
      for (const operationId of [...importOpIdsRef.current]) {
        if (!queued.has(operationId)) {
          importOpIdsRef.current.delete(operationId);
        }
      }
      if (
        importOpIdsRef.current.size === 0 &&
        state.importStatus === 'pending'
      ) {
        dispatch({
          code: state.syncError ?? 'version_conflict',
          generation,
          type: 'import/failed',
        });
      }
    }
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
      const rejectSanta = () => {
        if (
          pending.intent.kind === 'add' &&
          generationRef.current === generation &&
          isCartCookieEpochCurrent(cookieEpoch, context.merchantSlug)
        )
          pending.intent.options?.santaOffer?.onSettled?.('rejected');
      };
      const failCommand = (code: CartErrorCode, retryable: boolean) => {
        dispatch({
          code,
          generation,
          operationId: pending.operationId,
          retryable,
          type: 'command/failed',
        });
        if (!retryable) {
          rejectSanta();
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
            rejectSanta();
          }
          dispatch({
            code: ensured.code,
            generation,
            operationId: pending.operationId,
            retryable: ensured.retryable,
            type: 'command/failed',
          });
          return;
        }
        return;
      }
      if (experience && !(await observer.prepare(current.confirmed))) return;
      const command =
        experience?.envelope?.command ?? buildCommand(pending.intent, current);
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
        const fresh = await fetchSharedCartSnapshot(
          undefined,
          optionsRef.current.merchantSlug
        );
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
      // Checkout commits completion before cleanup runs. Refresh while holding
      // the queue head so a completed cart adopts without mutating, while later
      // user actions remain queued behind this clear barrier.
      if (pending.intent.kind === 'clear' && (await adoptIfTerminal())) return;
      if (!isCartCookieEpochCurrent(cookieEpoch, context.merchantSlug)) {
        if (experience) observer.cancel?.();
        return;
      }
      const envelope = experience?.envelope ?? {
        command,
        expectedVersion:
          pending.intent.kind === 'replace'
            ? pending.intent.expectedVersion
            : current.confirmed.version,
        operationId: pending.operationId,
      };
      const result = await (experience
        ? sendSharedCartCommand(
            envelope,
            optionsRef.current.merchantSlug,
            experience.policy
          )
        : sendSharedCartCommand(envelope, optionsRef.current.merchantSlug));
      if (!observer.finish(result)) return;
      if (generationRef.current !== generation) return;
      if (result.ok) {
        await reconcileSharedCartCommand(
          context,
          generation,
          cookieEpoch,
          pending,
          current.confirmed,
          result.snapshot
        );
        return;
      }
      if (result.code === 'cart_locked' && (await adoptIfTerminal())) return;
      if (result.code === 'version_conflict') {
        if (pending.intent.kind === 'replace') {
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
          dispatch({
            generation,
            operationId: pending.operationId,
            snapshot: result.snapshot,
            type: 'command/conflict',
          });
          return;
        }
        const fresh = await fetchSharedCartSnapshot(
          undefined,
          optionsRef.current.merchantSlug
        );
        if (generationRef.current !== generation) return;
        dispatch(
          fresh.ok
            ? {
                generation,
                operationId: pending.operationId,
                snapshot: fresh.snapshot,
                type: 'command/conflict',
              }
            : {
                code: fresh.code,
                generation,
                operationId: pending.operationId,
                retryable: fresh.retryable,
                type: 'command/failed',
              }
        );
        if (!fresh.ok && !fresh.retryable) rejectSanta();
        return;
      }
      failCommand(result.code, result.retryable);
    }
    void send();
  }, [bindingPending, enabled, linkPhase, sessionGeneration, state]);

  // Retry loop: the first failed entry requeues after backoff, capped so
  // a poisoned queue parks for an explicit retry instead of hammering.
  useEffect(() => {
    if (!enabled || bindingPending) return;
    const generation = sessionGeneration;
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
    sessionGeneration,
    state.queue,
    generationRef.current,
    dispatch,
  ]);

  useCartDisplayCache(context);
}
