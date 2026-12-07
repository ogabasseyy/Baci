import { createStorefrontReadDeadline } from '@/lib/create-storefront-read-deadline';

export const BRAND_AUTHORITY_CACHE_TIMEOUT_MS = 4_500;

function isDeadlineCancellationError(
  error: unknown,
  signal: AbortSignal
): boolean {
  if (error === signal.reason) return true;
  return (
    error instanceof Error &&
    (error.name === 'AbortError' || error.name === 'TimeoutError')
  );
}

/** Bound shared cached brand-authority reads with an inner TimeoutError deadline. */
export async function runBoundedBrandAuthorityCacheRead<T>(
  isBounded: boolean,
  readInventory: (signal?: AbortSignal) => Promise<T>
): Promise<T> {
  const deadline = isBounded
    ? createStorefrontReadDeadline(BRAND_AUTHORITY_CACHE_TIMEOUT_MS)
    : null;
  try {
    if (!deadline) {
      return await readInventory();
    }
    const inventoryPromise = readInventory(deadline.signal);
    inventoryPromise.catch(() => {
      // Prevent unhandled rejections if the inner deadline rejects first.
    });
    return await Promise.race([inventoryPromise, deadline.promise]);
  } catch (error) {
    if (
      deadline?.signal.aborted &&
      isDeadlineCancellationError(error, deadline.signal)
    ) {
      throw deadline.signal.reason;
    }
    throw error;
  } finally {
    deadline?.cleanup();
  }
}
