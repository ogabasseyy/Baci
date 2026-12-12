'use client';

import type { getSantaHolidayState } from '@baci/shared/lib/santa-holiday';
import { Info } from 'lucide-react';
import Link from 'next/link';
import { lazy, Suspense, useEffect, useRef } from 'react';
import { useChatwootOpenAvailable } from '@/components/storefront/chatwoot-widget';
import { useSantaHolidayState } from '@/components/storefront/ogabassey/use-santa-holiday-state';
import { requestChatwootOpen } from '@/components/storefront/request-chatwoot-open';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { asRoute } from '@/lib/routes';

const SantaChatDialog = lazy(() =>
  import('@/components/storefront/santa-chat/santa-chat-dialog').then(
    (module) => ({
      default: module.SantaChatDialog,
    })
  )
);

const wishStatus = {
  off: 'Santa is taking a break.',
  coming: 'Santa starts taking wishes on December 25.',
  wishes: 'Santa is taking Christmas wishes.',
};

export function OgabasseySantaWishInfo({
  initialState,
  pathPrefix,
}: {
  initialState?: ReturnType<typeof getSantaHolidayState>;
  pathPrefix: string;
}) {
  const { phase } = useSantaHolidayState(true, initialState);
  const hasChatwootLauncher = useChatwootOpenAvailable();
  const panelRef = useRef<HTMLElement>(null);

  useEffect(() => {
    // The app router can process the fragment before the streamed panel mounts.
    const panel = panelRef.current;
    if (panel && window.location.hash === `#${panel.id}`) {
      panel.scrollIntoView({ block: 'center', behavior: 'instant' });
    }
  }, []);

  return (
    <section
      aria-labelledby="wishes-heading"
      className="mx-auto my-5 max-w-7xl scroll-mt-28 rounded-2xl border border-store-border bg-store-background p-5 text-store-background-text sm:p-7"
      id="wishes"
      ref={panelRef}
    >
      <h2
        id="wishes-heading"
        className="mb-2 flex items-center gap-2 font-bold text-xl"
      >
        <Info aria-hidden="true" size={20} /> About the campaign
      </h2>
      <p>{wishStatus[phase]}</p>
      <div className="mt-4 flex flex-wrap items-center gap-3">
        {phase === 'wishes' ? (
          <Dialog>
            <DialogTrigger asChild>
              <Button>Send your wish to Santa</Button>
            </DialogTrigger>
            <DialogContent className="h-[min(34rem,85dvh)] max-w-lg overflow-hidden p-0">
              <DialogTitle className="sr-only">
                Send your wish to Santa
              </DialogTitle>
              <DialogDescription className="sr-only">
                Type your Christmas wish in Santa chat.
              </DialogDescription>
              <Suspense
                fallback={
                  <p role="status" className="p-4">
                    Opening Santa chat…
                  </p>
                }
              >
                <SantaChatDialog storefrontSlug="ogabassey" />
              </Suspense>
            </DialogContent>
          </Dialog>
        ) : null}
        {hasChatwootLauncher ? (
          <Button type="button" variant="outline" onClick={requestChatwootOpen}>
            Ask a question
          </Button>
        ) : (
          <Button asChild variant="outline">
            <Link href={asRoute(`${pathPrefix}/contact`)} prefetch={false}>
              Ask a question
            </Link>
          </Button>
        )}
      </div>
    </section>
  );
}
