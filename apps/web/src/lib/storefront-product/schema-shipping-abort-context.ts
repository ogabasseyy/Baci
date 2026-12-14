import { AsyncLocalStorage } from 'node:async_hooks';

const schemaShippingAbortStorage = new AsyncLocalStorage<AbortSignal>();

/**
 * Runs a schema-shipping enrichment callback with an active `AbortSignal` bound
 * in async execution context so `'use cache'` inner helpers can observe and
 * forward cancellation on cold misses without putting a non-serializable
 * `AbortSignal` into Next.js cache-key arguments.
 */
export function runWithSchemaShippingAbortSignal<T>(
  signal: AbortSignal,
  callback: () => Promise<T>
): Promise<T> {
  return schemaShippingAbortStorage.run(signal, callback);
}

export function getActiveSchemaShippingAbortSignal(): AbortSignal | undefined {
  return schemaShippingAbortStorage.getStore();
}
