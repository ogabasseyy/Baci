import { hasSantaSavingsChallengeEnded } from '@baci/shared/lib/santa-holiday';
import Image from 'next/image';
import Link from 'next/link';
import { Button } from '@/components/ui/button';
import {
  OGABASSEY_STOREFRONT_APP_STORE_URL,
  OGABASSEY_STOREFRONT_PLAY_STORE_URL,
} from '@/config/platform';
import { asRoute } from '@/lib/routes';

// The announced opening is midnight on December 7 in Africa/Lagos.
const savingsChallengeOpen = Date.parse('2026-12-06T23:00:00Z');

export function OgabasseySantaSavingsDetails({
  pathPrefix,
}: {
  pathPrefix: string;
}) {
  const now = new Date();
  const upcoming = now.getTime() < savingsChallengeOpen;
  const ended = hasSantaSavingsChallengeEnded(now);
  return (
    <section
      aria-labelledby="santa-savings-heading"
      className="mx-auto max-w-4xl px-4 py-8 sm:px-6 sm:py-12"
    >
      <div className="flex flex-col items-start gap-5 rounded-2xl bg-emerald-950 p-6 text-white sm:flex-row sm:items-center sm:p-8">
        <div className="flex-1 space-y-3">
          <h1
            id="santa-savings-heading"
            className="font-bold text-3xl sm:text-4xl"
          >
            Santa Savings Challenge
          </h1>
          <p className="font-semibold text-emerald-100">
            December 7–25, 2026 · Lagos time
          </p>
          <p>
            {ended
              ? 'The challenge has ended. You can still view your plan in Wallet.'
              : upcoming
                ? 'Enrollment opens at midnight on December 7, Lagos time.'
                : 'Pick a device and save towards it in the Ogabassey app.'}
          </p>
        </div>
        <Image
          src="/campaigns/santa-savings-illustration.webp"
          alt=""
          width={144}
          height={144}
          className="h-auto w-24 sm:w-36"
        />
      </div>

      <div className="mt-7 space-y-4">
        {ended ? null : (
          <>
            <h2 className="font-semibold text-xl">
              {upcoming ? 'How to join when enrollment opens' : 'How to join'}
            </h2>
            <ol className="list-decimal space-y-2 pl-6">
              <li>
                Sign in to the Ogabassey app and open the challenge in Wallet.
              </li>
              <li>
                Choose your device and savings target, then make manual
                contributions.
              </li>
              <li>
                Once you meet your target, you can send Santa a letter in the
                app.
              </li>
            </ol>
            <p>
              {upcoming
                ? 'New shoppers can join once enrollment opens.'
                : 'New shoppers can join.'}{' '}
              Auto-debit is off for this challenge.
            </p>
          </>
        )}
        <div className="flex flex-wrap items-center gap-3">
          <Button asChild>
            <a href="ogabassey://wallet/savings/santa">
              Open challenge in the app
            </a>
          </Button>
          <Button asChild variant="outline">
            <a href={OGABASSEY_STOREFRONT_APP_STORE_URL}>App Store</a>
          </Button>
          <Button asChild variant="outline">
            <a href={OGABASSEY_STOREFRONT_PLAY_STORE_URL}>Google Play</a>
          </Button>
        </div>
        <Link
          className="inline-block font-medium underline"
          href={asRoute(`${pathPrefix}/black-friday#wishes`)}
          prefetch={false}
        >
          Santa campaign enquiries
        </Link>
      </div>
    </section>
  );
}
