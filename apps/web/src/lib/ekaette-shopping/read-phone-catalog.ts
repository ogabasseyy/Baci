const READ_MS = 1500;

// Restrict this to idempotent catalogue reads. Bound the wait even when
// the adapter ignores cancellation, and discard any late result.
export async function readPhoneCatalog<T>(
  signal: AbortSignal,
  read: (attempt: AbortSignal) => Promise<T>,
  retryTimeout = false
): Promise<T> {
  signal.throwIfAborted();
  const controller = new AbortController();
  const attempt = AbortSignal.any([signal, controller.signal]);
  const timer = setTimeout(() => controller.abort(), READ_MS);
  const expiry = Promise.withResolvers<never>();
  const onAbort = () => expiry.reject(attempt.reason);
  attempt.addEventListener('abort', onAbort, { once: true });
  try {
    return await Promise.race([expiry.promise, read(attempt)]);
  } catch (error) {
    signal.throwIfAborted();
    if (!retryTimeout || !controller.signal.aborted) throw error;
  } finally {
    clearTimeout(timer);
    attempt.removeEventListener('abort', onAbort);
  }
  return readPhoneCatalog(signal, read);
}
