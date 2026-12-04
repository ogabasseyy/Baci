import 'server-only';
import type { ExecuteJumiaOrderSql } from './web-order-durable-ports';

/** Release the caller on cancellation even if a private executor never settles. */
export async function awaitJumiaOrderCommit(
  execute: ExecuteJumiaOrderSql,
  ...call: Parameters<ExecuteJumiaOrderSql>
) {
  const signal = call[2];
  if (signal.aborted) return null;
  const aborted = Promise.withResolvers<null>();
  const onAbort = () => aborted.resolve(null);
  signal.addEventListener('abort', onAbort, { once: true });
  try {
    if (signal.aborted) return null;
    const raw = await Promise.race([execute(...call), aborted.promise]);
    return signal.aborted ? null : raw;
  } finally {
    signal.removeEventListener('abort', onAbort);
  }
}
