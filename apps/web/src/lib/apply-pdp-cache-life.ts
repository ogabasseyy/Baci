import { cacheLife } from 'next/cache';

type PdpMediaStatus =
  | { kind: 'product'; mediaIncomplete?: boolean }
  | { kind: 'redirect' }
  | null;

/** Apply the same recovery window to the core read and both cached projections. */
export function applyPdpCacheLife(snapshot: PdpMediaStatus) {
  if (snapshot?.kind === 'product' && snapshot.mediaIncomplete) {
    cacheLife({ stale: 30, revalidate: 30, expire: 600 });
    return;
  }
  cacheLife('products');
}
