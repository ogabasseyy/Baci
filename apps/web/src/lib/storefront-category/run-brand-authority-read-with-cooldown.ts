import { createStorefrontReadDeadline } from '@/lib/create-storefront-read-deadline';
import { isExpectedBrandAuthorityInventoryRejection } from '@/lib/storefront-category/brand-authority-inventory-rejection';
import { isStorefrontPdpSemanticTimeout } from '@/lib/storefront-product/is-storefront-pdp-semantic-timeout';
import type { createStorefrontPdpSemanticReadCooldown } from '@/lib/storefront-product/storefront-pdp-semantic-read-cooldown-store';

export type BrandAuthorityReadCooldown = ReturnType<
  typeof createStorefrontPdpSemanticReadCooldown
>;

/** Race a brand-authority cache read outside `'use cache'` with quiet timeouts and per-scope cooldown. */
export async function runBrandAuthorityReadWithCooldown<T>(args: {
  cooldown: BrandAuthorityReadCooldown;
  scope: string;
  timeoutMs: number;
  readInventory: () => Promise<T>;
  warningMessage: string;
  warningContext: Record<string, unknown>;
}): Promise<T | null> {
  if (args.cooldown.isCoolingDown(args.scope)) {
    return null;
  }
  if (!Number.isFinite(args.timeoutMs) || args.timeoutMs <= 0) {
    return null;
  }

  let deadline: ReturnType<typeof createStorefrontReadDeadline> | null = null;

  try {
    const inventoryPromise = args.readInventory();
    // Clear the cooldown if a slow cold read finishes warming `'use cache'`
    // after the outer deadline degrades, and prevent unhandled rejections.
    inventoryPromise.then(
      () => {
        args.cooldown.clear(args.scope);
      },
      (lateError) => {
        if (isExpectedBrandAuthorityInventoryRejection(lateError)) {
          args.cooldown.clear(args.scope);
        }
      }
    );
    deadline = createStorefrontReadDeadline(args.timeoutMs);
    const inventory = await Promise.race([inventoryPromise, deadline.promise]);
    args.cooldown.clear(args.scope);
    return inventory;
  } catch (error) {
    if (isExpectedBrandAuthorityInventoryRejection(error)) {
      return null;
    }
    args.cooldown.markFailure(args.scope);
    if (!isStorefrontPdpSemanticTimeout(error)) {
      console.warn(args.warningMessage, {
        ...args.warningContext,
        error,
      });
    }
    return null;
  } finally {
    deadline?.cleanup();
  }
}
