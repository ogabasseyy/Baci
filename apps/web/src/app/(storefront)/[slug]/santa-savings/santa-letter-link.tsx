'use client';

import '@/app/(storefront)/storefront-core.css';
import '@/app/(storefront)/storefront-utility.css';

import type { santaEmailAttribution } from '@baci/shared/lib/santa-email-attribution';
import { useEffect, useRef } from 'react';
import { Button } from '@/components/ui/button';
import {
  OGABASSEY_STOREFRONT_APP_STORE_URL,
  OGABASSEY_STOREFRONT_PLAY_STORE_URL,
} from '@/config/platform';

export function SantaLetterLink({
  attribution,
}: {
  attribution: ReturnType<typeof santaEmailAttribution>;
}) {
  const href =
    'ogabassey://santa?' +
    new URLSearchParams({ intent: 'letter', ...attribution }).toString();
  const attempted = useRef<string | null>(null);
  useEffect(() => {
    // Mail clients can open tracked links in a browser which blocks automatic
    // app launches. Leave an explicit, user-initiated link available below.
    if (
      !/Android|iPhone|iPad|iPod/i.test(navigator.userAgent) ||
      document.visibilityState !== 'visible' ||
      attempted.current === href
    )
      return;
    attempted.current = href;
    try {
      window.location.assign(href);
    } catch {
      // Restricted webviews can reject a custom scheme.
    }
  }, [href]);
  return (
    <section className="mx-auto my-10 max-w-lg rounded-3xl border-2 border-store-foreground bg-store-background p-6 text-store-background-text shadow-[4px_4px_0_var(--store-foreground)]">
      <p className="font-bold text-store-primary text-sm uppercase tracking-wide">
        Christmas at Ogabassey
      </p>
      <h1 className="my-4 font-bold text-3xl">Dear Santa…</h1>
      <p>
        What gadget would you love, and what would it help you do? Write your
        letter in the Ogabassey app. Saving is optional.
      </p>
      <Button
        asChild
        className="my-5 min-h-12 w-full rounded-full bg-store-primary font-bold text-store-primary-text hover:bg-store-primary/90"
      >
        <a href={href}>Write my letter to Santa</a>
      </Button>
      <p className="text-sm">
        If the letter doesn’t open, update the app, tap the floating Santa head
        and choose “Write a letter to Santa”.
      </p>
      <div className="mt-4 flex flex-wrap gap-5 font-semibold underline">
        <a href={OGABASSEY_STOREFRONT_APP_STORE_URL}>App Store</a>
        <a href={OGABASSEY_STOREFRONT_PLAY_STORE_URL}>Google Play</a>
      </div>
    </section>
  );
}
