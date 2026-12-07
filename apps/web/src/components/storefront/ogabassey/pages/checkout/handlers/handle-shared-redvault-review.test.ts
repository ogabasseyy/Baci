import { beforeEach, expect, it, vi } from 'vitest';
import { createContext } from '../hooks/checkout-order-submission.test-support';
import { handleSharedRedvaultReview } from './handle-shared-redvault-review';
import { recoverTerminalRedvaultReviewForContext } from './recover-terminal-redvault-review';
import { submitPreparedCheckout } from './submit-prepared-checkout';

vi.mock('./recover-terminal-redvault-review', () => ({
  recoverTerminalRedvaultReviewForContext: vi.fn().mockResolvedValue(false),
}));
vi.mock('./submit-prepared-checkout', () => ({
  submitPreparedCheckout: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('@/hooks/use-toast', () => ({ toast: vi.fn() }));
beforeEach(() => vi.clearAllMocks());

it.each([
  ['reviewed-cart', 'reviewed-cart', true],
  ['different-cart', 'reviewed-cart', false],
  ['reviewed-cart', undefined, false],
] as const)('continues a reviewed order only for its own active cart (%s)', async (cartId, reviewedCartId, expected) => {
  const context = createContext();
  context.cart.sharedCartEnabled = true;
  context.cart.sharedCartRef = { cartId, version: 1 };
  context.cart.checkoutCart = [
    { id: 'item', quantity: 1, price: 100 } as never,
  ];
  context.payment.session.method = 'uba_redvault';
  context.payment.session.redvault.orderReady = {
    cartId: reviewedCartId,
    checkoutFingerprint: 'same-fingerprint',
  } as never;
  const prepared = {
    kind: 'ready',
    identity: { checkoutFingerprint: 'same-fingerprint' },
  } as never;

  if (!context.merchant) throw new Error('Missing fixture merchant');
  const handled = await handleSharedRedvaultReview(
    context,
    context.merchant,
    prepared
  );

  expect(handled).toBe(true);
  expect(submitPreparedCheckout).toHaveBeenCalledTimes(expected ? 1 : 0);
  expect(recoverTerminalRedvaultReviewForContext).not.toHaveBeenCalled();
  expect(context.processing.releaseSubmission).toHaveBeenCalledTimes(
    expected ? 0 : 1
  );
});

it('continues the old review when a replacement cart exists but has no items', async () => {
  const context = createContext();
  context.cart.sharedCartEnabled = true;
  context.cart.sharedCartRef = { cartId: 'replacement-cart', version: 1 };
  context.cart.checkoutCart = [];
  context.payment.session.method = 'uba_redvault';
  context.payment.session.redvault.orderReady = {
    cartId: 'reviewed-cart',
    checkoutFingerprint: `uba_redvault:${JSON.stringify({ merchantId: 'm', items: [{ id: 'phone' }] })}`,
  } as never;
  const prepared = {
    kind: 'ready',
    identity: {
      checkoutFingerprint: `uba_redvault:${JSON.stringify({ merchantId: 'm', items: [] })}`,
    },
  } as never;
  if (!context.merchant) throw new Error('Missing fixture merchant');
  expect(
    await handleSharedRedvaultReview(context, context.merchant, prepared)
  ).toBe(true);
  expect(submitPreparedCheckout).toHaveBeenCalledOnce();
});

it('blocks a legacy review with no cart identity even when the replacement cart is empty', async () => {
  const context = createContext();
  context.cart.sharedCartEnabled = true;
  context.cart.sharedCartRef = { cartId: 'replacement-cart', version: 1 };
  context.cart.checkoutCart = [];
  context.payment.session.method = 'uba_redvault';
  context.payment.session.redvault.orderReady = {
    checkoutFingerprint: `uba_redvault:${JSON.stringify({ merchantId: 'm', items: [{ id: 'phone' }] })}`,
  } as never;
  const prepared = {
    kind: 'ready',
    identity: {
      checkoutFingerprint: `uba_redvault:${JSON.stringify({ merchantId: 'm', items: [] })}`,
    },
  } as never;
  if (!context.merchant) throw new Error('Missing fixture merchant');
  expect(
    await handleSharedRedvaultReview(context, context.merchant, prepared)
  ).toBe(true);
  expect(submitPreparedCheckout).not.toHaveBeenCalled();
});

it('does not load submit-prepared-checkout on non-UBA or unready shared-cart review paths', async () => {
  vi.resetModules();
  const submitLoaderSpy = vi.fn();
  vi.doMock('./submit-prepared-checkout', () => {
    submitLoaderSpy();
    return { submitPreparedCheckout: vi.fn() };
  });
  vi.doMock('./recover-terminal-redvault-review', () => ({
    recoverTerminalRedvaultReviewForContext: vi.fn().mockResolvedValue(false),
  }));

  const { handleSharedRedvaultReview: freshHandler } = await import(
    './handle-shared-redvault-review'
  );
  const context = createContext();
  context.cart.sharedCartEnabled = true;
  context.cart.sharedCartRef = { cartId: 'cart-1', version: 1 };
  context.payment.session.method = 'paystack';
  if (!context.merchant) throw new Error('Missing fixture merchant');

  const handled = await freshHandler(context, context.merchant, {
    kind: 'ready',
    identity: { checkoutFingerprint: 'fp-1' },
  } as never);

  expect(handled).toBe(false);
  expect(submitLoaderSpy).not.toHaveBeenCalled();
  vi.doUnmock('./submit-prepared-checkout');
  vi.doUnmock('./recover-terminal-redvault-review');
});
