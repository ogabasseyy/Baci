import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const appRoot = resolve(__dirname, '..');

/**
 * Architectural guardrail: every post-order mobile payment completion rail
 * must delegate cart cleanup through `clearCartForCompletedOrder` (backed by
 * `@baci/shared/contracts` order-cart-cleanup) instead of calling raw
 * `clearCart()`, preventing partial POD/prepaid checkouts from wiping
 * unpurchased items on any rail.
 */
describe('mobile order-scoped cart cleanup architectural guardrail', () => {
  const completionRails = [
    'components/payment-gateway/payment-gateway-order-completion.ts',
    'components/payment-gateway/payment-gateway-crypto-success.ts',
    'app/bank-transfer/index.tsx',
    'app/crypto-payment/index.tsx',
    'components/bnpl-checkout/use-bnpl-checkout-controller.ts',
    'lib/deferred-bank-offer-cart.ts',
    'components/checkout/resolve-checkout-redvault-fence.ts',
  ];

  it.each(
    completionRails
  )('delegates completed-order cart cleanup in %s through clearCartForCompletedOrder', (relPath) => {
    const source = readFileSync(resolve(appRoot, relPath), 'utf8');
    expect(source).toContain('clearCartForCompletedOrder');
  });

  it('backs scoped-order-cart-cleanup with the shared state machine contract', () => {
    const facade = readFileSync(
      resolve(appRoot, 'lib/scoped-order-cart-cleanup.ts'),
      'utf8'
    );
    expect(facade).toContain('consumeOrderCartCleanupInState');
    expect(facade).toContain('resolveOrderCartCleanupAction');
  });
});
