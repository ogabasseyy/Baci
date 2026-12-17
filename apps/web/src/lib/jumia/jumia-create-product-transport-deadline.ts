import 'server-only';

export async function withinJumiaCreateDeadline<T>(
  parent: AbortSignal,
  deadline: number,
  now: () => number,
  run: (signal: AbortSignal) => Promise<T>
): Promise<T | null> {
  const budget = deadline - now();
  if (parent.aborted || !Number.isFinite(budget) || budget <= 0) return null;
  const timeout = new AbortController();
  const signal = AbortSignal.any([parent, timeout.signal]);
  const interrupted = Promise.withResolvers<null>();
  const stop = () => interrupted.resolve(null);
  signal.addEventListener('abort', stop, { once: true });
  const timer = setTimeout(() => timeout.abort(), Math.ceil(budget));
  try {
    if (signal.aborted || now() >= deadline) return null;
    const result = await Promise.race([run(signal), interrupted.promise]);
    return !signal.aborted && now() < deadline ? result : null;
  } catch {
    // Provider and port errors are intentionally opaque to all consumers.
    return null;
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', stop);
  }
}
