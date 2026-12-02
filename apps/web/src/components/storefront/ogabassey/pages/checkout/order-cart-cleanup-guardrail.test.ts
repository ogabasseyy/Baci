import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const webSrcRoot = resolve(process.cwd(), 'src');

/**
 * Architectural guardrail: every post-order web payment completion surface
 * must delegate cart cleanup through the unified order-scoped cleanup contract
 * (`useScopedCompletedCartClear` / `clearCartForOrder`) instead of invoking
 * unscoped `clearCart()` directly, so partial POD/prepaid group checkouts
 * never wipe unpurchased items on any payment rail.
 */
describe('web order-scoped cart cleanup architectural guardrail', () => {
  it('routes checkout/success, bnpl-launcher, and redvault-submit-fence through order-scoped cleanup', () => {
    const checkoutSuccess = readFileSync(
      resolve(
        webSrcRoot,
        'app/(storefront)/[slug]/(commerce)/checkout/success/page.tsx'
      ),
      'utf8'
    );
    expect(checkoutSuccess).toContain('useScopedCompletedCartClear');

    const bnplLauncher = readFileSync(
      resolve(
        webSrcRoot,
        'components/storefront/ogabassey/pages/bnpl-launcher.tsx'
      ),
      'utf8'
    );
    expect(bnplLauncher).toContain('useScopedCompletedCartClear');
    expect(bnplLauncher).not.toContain('const clearCart = useCartSafe()?.clearCart');

    const redvaultFence = readFileSync(
      resolve(
        webSrcRoot,
        'components/storefront/ogabassey/pages/checkout/handlers/redvault-submit-fence.ts'
      ),
      'utf8'
    );
    expect(redvaultFence).toContain('clearCartForOrder(paidOrder.orderId)');

    const subsetModule = readFileSync(
      resolve(
        webSrcRoot,
        'components/storefront/ogabassey/pages/checkout/pod-checkout-subset.ts'
      ),
      'utf8'
    );
    expect(subsetModule).toContain('consumeOrderCartCleanupInState');
    expect(subsetModule).toContain('resolveOrderCartCleanupAction');
  });
});
