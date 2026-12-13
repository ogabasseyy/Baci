'use client';

import { type ReactNode, useEffect, useState } from 'react';

function loadStorefrontChatStyles() {
  return import('@/app/(storefront)/storefront-chat.css');
}

/** Load the launcher sheet when the already-deferred chat widget mounts.
 *  First-input deferral left the 1.6s footer chrome unstyled until an
 *  unrelated tap, so the launcher sat in normal flow instead of the corner. */
export function StorefrontChatStyleLoader({
  children,
}: {
  children: ReactNode;
}) {
  const [settled, setSettled] = useState(false);
  useEffect(() => {
    let active = true;
    void loadStorefrontChatStyles()
      .catch((error: unknown) => {
        console.error(
          new Error('Failed to load chat stylesheet', { cause: error })
        );
      })
      .finally(() => {
        // Fail open for support access if the stylesheet request fails.
        if (active) setSettled(true);
      });
    return () => {
      active = false;
    };
  }, []);

  return settled ? children : null;
}
