import {
  isCartCookieEpochCurrent,
  peekCartCookieEpoch,
} from './cart-cross-tab-lock';
import type { EnsureCartResult } from './shared-cart-hook-support';
import { createImportFinisher } from './shared-cart-import-finish';
import type { createCartProvisioning } from './shared-cart-provisioning';
import { getCartSessionGeneration } from './shared-cart-storage';

const loadProvisioning = () => import('./shared-cart-provisioning');

/** Most storefront visits never create or restore a server-side cart. */
export function createDeferredCartProvisioning(
  context: Parameters<typeof createCartProvisioning>[0],
  load = loadProvisioning
): ReturnType<typeof createCartProvisioning> {
  const {
    enabledRef,
    generationRef,
    linkRunRef,
    merchantSlug,
    cookieEpochRef,
  } = context;

  async function ensureCart(
    canProceed: () => boolean = () => true
  ): Promise<EnsureCartResult> {
    const generation = generationRef.current;
    const linkRun = linkRunRef.current;
    const cookieEpoch = cookieEpochRef.current?.value;
    const storageGeneration = getCartSessionGeneration(merchantSlug);
    const active = () =>
      enabledRef.current &&
      generationRef.current === generation &&
      linkRunRef.current === linkRun &&
      getCartSessionGeneration(merchantSlug) === storageGeneration &&
      canProceed();

    try {
      const { createCartProvisioning } = await load();
      if (!active()) return null;
      // A cross-tab revocation can happen while the chunk is downloading.
      // Let the existing writer handle storage failures and notify invalidation
      // if the browser's epoch changed before our continuation.
      if (
        cookieEpochRef.current?.value !== cookieEpoch ||
        (peekCartCookieEpoch(merchantSlug) !== cookieEpoch &&
          !isCartCookieEpochCurrent(cookieEpoch, merchantSlug))
      ) {
        return null;
      }
      return createCartProvisioning(context).ensureCart(active);
    } catch {
      return active()
        ? { ok: false, code: 'temporarily_unavailable', retryable: true }
        : null;
    }
  }

  return { ensureCart, finishImportOp: createImportFinisher(context) };
}
