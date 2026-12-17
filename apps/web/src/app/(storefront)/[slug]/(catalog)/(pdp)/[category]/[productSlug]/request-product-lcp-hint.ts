import { cache } from 'react';
import { getCachedProductLcpHint } from '@/lib/cached-data';

// React scopes this slot to one render. Primitive keys let the speculative
// preload and the resolved merchant share a read only for the exact same PDP.
export const requestProductLcpHint = cache(
  (merchantId: string, productSlug: string) => {
    const load = () =>
      getCachedProductLcpHint(merchantId, productSlug, {
        includeVariants: true,
      });
    let speculative: ReturnType<typeof load> | undefined;
    let authoritative: ReturnType<typeof load> | undefined;
    return {
      preload() {
        speculative ??= authoritative ?? load();
        return speculative;
      },
      read() {
        // A failed speculative read must not poison authoritative routing.
        // If routing starts first it owns the sole attempt.
        authoritative ??= speculative ? speculative.catch(load) : load();
        return authoritative;
      },
    };
  }
);
