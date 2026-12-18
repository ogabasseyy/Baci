import type { CartItemIdentity, CartSnapshot } from '@baci/shared/cart';
import type { CartItem } from '@/stores/cart-store.types';
import type { SharedCartWrite } from '@/stores/shared-cart-writer';
import type { CartProductShell } from './display';
import type { PendingCartReceiptStore } from './pending-request';
import type { NativeCartClient } from './shared-cart-client';

export interface NativeSharedCartRef {
  merchantId: string;
  cartId: string;
}
export type NativeCartStatus =
  | 'loading'
  | 'pending'
  | 'ready'
  | 'error'
  | 'choice_required';
export interface NativeCartControllerOptions {
  merchantId: string;
  getOwnerSubject?(): string | null;
  client: Pick<
    NativeCartClient,
    'context' | 'bootstrap' | 'read' | 'create' | 'command' | 'recoverCreation'
  > &
    Partial<
      Pick<
        NativeCartClient,
        | 'redeem'
        | 'recoverHandoff'
        | 'previewHandoff'
        | 'restartSession'
        | 'recoverAccountLink'
        | 'linkAccount'
        | 'savedAccountCart'
        | 'prepareCheckout'
      >
    >;
  receipts?: PendingCartReceiptStore;
  newOperationId(): string;
  getLegacy(): { items: CartItem[]; sharedCartRef?: NativeSharedCartRef };
  repairLegacy?(items: CartItem[]): void;
  loadProduct(
    merchantId: string,
    productId: string
  ): Promise<CartProductShell | null>;
  publish(
    snapshot: CartSnapshot,
    display: { items: CartItem[]; metadataReady: boolean }
  ): void;
  status(status: NativeCartStatus, code?: string): void;
  /** Screen-only update while shopper edits wait for the server. */
  showItems?(items: CartItem[]): void;
  /** A shopper edit went through (or an uncertain one was confirmed by the server). */
  onWriteSucceeded?(): void;
  /** A shopper edit failed: undone for certain, or possibly still applied. */
  onWriteFailed?(
    action: SharedCartWrite,
    error: unknown,
    outcome: 'rolled_back' | 'unconfirmed'
  ): void;
  isCurrent(): boolean;
  onHandoffCommitted?(handoffId: string): void;
  onMergeConflicts?(items: CartItemIdentity[], reason?: string): void;
}
