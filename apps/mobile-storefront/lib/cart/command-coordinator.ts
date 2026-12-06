import type {
  CartMutationInput,
  CartSnapshot,
  CreateCartInput,
} from '@baci/shared/cart';
import {
  type ExclusiveOfferRecoveryMeta,
  type PendingCartBody,
  pendingCartBodySchema,
  type SantaCleanupRecoveryMeta,
} from '@/schemas/cart-pending-request';

import {
  type PendingCartReceiptStore,
  type PendingCartRequest,
  pendingCartRequest,
} from './pending-request';
import { type NativeCartClient, NativeCartError } from './shared-cart-client';

export interface CommandRecoveryMeta {
  exclusiveOffer?: ExclusiveOfferRecoveryMeta;
  santaCleanup?: SantaCleanupRecoveryMeta;
  replaceOperationId?: string;
}

interface CoordinatorOptions {
  merchantId: string;
  client: Pick<NativeCartClient, 'command' | 'create'> &
    Partial<NativeCartClient>;
  getActor(): Promise<string>;
  getOwnerSubject?(): string | null;
  isCurrent(): boolean;
  onSnapshot(snapshot: CartSnapshot): void;
  receipts?: PendingCartReceiptStore;
}
// Definitive rejections release the key; transient outcomes retain it.
const DEFINITIVE_REJECTION_CODES: ReadonlySet<string> = new Set(
  'unauthorized,merchant_unavailable,not_found,expired,version_conflict,idempotency_conflict,invalid_item,cart_locked,refresh_required,merge_conflict,too_many_lines,handoff_consumed,missing_proof,expired_proof,invalid_proof,merchant_mismatch,invalid_request'.split(
    ','
  )
);

function isDefinitiveRejection(error: unknown): boolean {
  return (
    error instanceof NativeCartError &&
    !error.indeterminate &&
    DEFINITIVE_REJECTION_CODES.has(error.code)
  );
}

/** Serializes sent operations and keeps the exact request until an acknowledged reply. */
export function createCartCommandCoordinator(options: CoordinatorOptions) {
  const receipts = options.receipts ?? pendingCartRequest;
  let tail: Promise<unknown> = Promise.resolve();
  const serial = <T>(run: () => Promise<T>): Promise<T> => {
    const next = tail.then(run, run);
    tail = next;
    return next;
  };
  async function assertActor(actor?: string): Promise<string> {
    const current = await options.getActor();
    if (!options.isCurrent() || !current || (actor && current !== actor))
      throw new NativeCartError('session_changed');
    return current;
  }
  async function clearIfDefinitive(e: unknown, actor: string, opId: string) {
    if (isDefinitiveRejection(e)) {
      await assertActor(actor);
      await receipts.clear(options.merchantId, opId);
    }
  }
  function assertValidCart(
    r: { cart?: CartSnapshot | null } | null | undefined
  ) {
    if (
      !r?.cart ||
      r.cart.merchantId.toLowerCase() !== options.merchantId.toLowerCase()
    )
      throw new NativeCartError('invalid_cart_reply', true);
    return r.cart;
  }
  const finishCart = async (
    actor: string,
    opId: string,
    result: { cart?: CartSnapshot | null } | null | undefined,
    deferReceipt = false,
    check: () => unknown = () => assertActor(actor)
  ): Promise<CartSnapshot> => {
    const cart = assertValidCart(result);
    if (!deferReceipt) await receipts.clear(options.merchantId, opId);
    await check();
    if (!deferReceipt) options.onSnapshot(cart);
    return cart;
  };
  async function transmit(
    request: PendingCartRequest
  ): Promise<CartSnapshot | null> {
    const parsed = pendingCartBodySchema.safeParse(request.body);
    if (
      !parsed.success ||
      (parsed.data.kind === 'handoff'
        ? parsed.data.input.attemptId
        : parsed.data.input.operationId) !== request.operationId
    )
      throw new NativeCartError('invalid_pending_operation');
    const body = parsed.data;
    if (body.kind === 'account') return transmitAccount(request, body);
    await assertActor(request.actor);
    if (
      body.kind === 'command' &&
      body.exclusiveOffer &&
      !(Date.parse(body.exclusiveOffer.expiresAt) > Date.now())
    ) {
      throw new NativeCartError('invalid_item');
    }
    let result: Awaited<ReturnType<NativeCartClient['command']>> | undefined;
    try {
      result =
        body.kind === 'create'
          ? ((await options.client.recoverCreation?.(request.operationId)) ??
            (await options.client.create(body.input)))
          : body.kind === 'handoff'
            ? ((await options.client.recoverHandoff?.(request.operationId)) ??
              (await options.client.redeem?.(body.input)))
            : await options.client.command(body.input, body.cartId);
    } catch (error) {
      await clearIfDefinitive(error, request.actor, request.operationId);
      throw error;
    }
    await assertActor(request.actor);
    if (body.kind === 'handoff' && result && !result.cart) {
      await receipts.clear(options.merchantId, request.operationId);
      await assertActor(request.actor);
      return null;
    }
    return finishCart(
      request.actor,
      request.operationId,
      result,
      body.kind === 'command' && Boolean(body.exclusiveOffer)
    );
  }
  async function transmitAccount(
    request: PendingCartRequest,
    body: Extract<PendingCartBody, { kind: 'account' }>
  ): Promise<CartSnapshot> {
    const assertOwner = () => {
      if (
        !options.isCurrent() ||
        options.getOwnerSubject?.() !== body.ownerSubject
      )
        throw new NativeCartError('session_changed');
    };
    const runAccountStep = async <T>(fn: () => Promise<T>): Promise<T> => {
      try {
        return await fn();
      } catch (error) {
        assertOwner();
        await clearIfDefinitive(error, request.actor, request.operationId);
        throw error;
      }
    };
    assertOwner();
    const { recoverAccountLink, linkAccount } = options.client;
    if (!recoverAccountLink || !linkAccount)
      throw new NativeCartError('temporarily_unavailable');
    const recover = () =>
      runAccountStep(() =>
        recoverAccountLink(
          request.operationId,
          body.ownerSubject,
          request.actor
        )
      );
    let result = await recover();
    assertOwner();
    if (!result) {
      await assertActor(request.actor);
      await runAccountStep(() => linkAccount(body.input));
      assertOwner();
      result = await recover();
    }
    assertOwner();
    return finishCart(
      request.actor,
      request.operationId,
      result,
      false,
      assertOwner
    );
  }
  async function persistRequest(
    body: PendingCartBody,
    replaceOperationId?: string
  ): Promise<PendingCartRequest> {
    const actor = await assertActor();
    const parsed = pendingCartBodySchema.safeParse(body);
    if (!parsed.success) throw new NativeCartError('invalid_request');
    const data = parsed.data;
    const operationId =
      data.kind === 'handoff' ? data.input.attemptId : data.input.operationId;
    const nextRequest = { actor, operationId, body: data };
    const pending = await receipts.read(options.merchantId);
    if (pending) {
      if (replaceOperationId && pending.operationId === replaceOperationId) {
        if (pending.actor !== actor)
          throw new NativeCartError('session_changed');
        if (!receipts.replace)
          throw new NativeCartError('temporarily_unavailable');
        await receipts.replace(
          options.merchantId,
          replaceOperationId,
          nextRequest
        );
        return nextRequest;
      }
      const existing = pendingCartBodySchema.safeParse(pending.body);
      if (
        body.kind === 'account' &&
        existing.success &&
        JSON.stringify(existing.data) === JSON.stringify(data)
      )
        return pending;
      throw new NativeCartError('pending_operation');
    }
    await receipts.save(options.merchantId, nextRequest);
    return nextRequest;
  }
  const executeCart = async (body: PendingCartBody, replaceId?: string) => {
    const snapshot = await transmit(await persistRequest(body, replaceId));
    if (!snapshot) throw new NativeCartError('invalid_cart_reply', true);
    return snapshot;
  };
  const persistCommand = (
    cartId: string,
    input: CartMutationInput,
    meta?: CommandRecoveryMeta
  ) =>
    persistRequest(
      {
        kind: 'command',
        cartId,
        input,
        ...(meta?.exclusiveOffer
          ? { exclusiveOffer: meta.exclusiveOffer }
          : {}),
        ...(meta?.santaCleanup ? { santaCleanup: meta.santaCleanup } : {}),
      },
      meta?.replaceOperationId
    );
  return {
    create: (input: CreateCartInput) =>
      serial(() => executeCart({ kind: 'create', input })),
    command: (
      cartId: string,
      input: CartMutationInput,
      meta?: CommandRecoveryMeta
    ) =>
      serial(async () =>
        assertValidCart({
          cart: await transmit(await persistCommand(cartId, input, meta)),
        })
      ),
    stageCommand: (
      cartId: string,
      input: CartMutationInput,
      meta?: CommandRecoveryMeta
    ) =>
      serial(async () => {
        await persistCommand(cartId, input, meta);
      }),
    redeem: (input: Extract<PendingCartBody, { kind: 'handoff' }>['input']) =>
      serial(async () =>
        transmit(await persistRequest({ kind: 'handoff', input }))
      ),
    linkAccount: (
      input: Extract<PendingCartBody, { kind: 'account' }>['input']
    ) =>
      serial(() => {
        const ownerSubject = options.getOwnerSubject?.();
        if (!ownerSubject) throw new NativeCartError('unauthorized');
        return executeCart({ kind: 'account', ownerSubject, input });
      }),
    clearPending: (operationId: string) =>
      serial(async () => {
        const pending = await receipts.read(options.merchantId);
        if (pending?.operationId !== operationId) return;
        await assertActor(pending.actor);
        await receipts.clear(options.merchantId, operationId);
      }),
    recover: () =>
      serial(async () => {
        await assertActor();
        const request = await receipts.read(options.merchantId);
        return request ? transmit(request) : null;
      }),
  };
}
