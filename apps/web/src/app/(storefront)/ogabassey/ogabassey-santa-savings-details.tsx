import { SANTA_SAVINGS_GUIDE } from '@baci/shared/constants';
import {
  getSantaHolidayState,
  getSantaSavingsEnrollmentPhase,
} from '@baci/shared/lib/santa-holiday';
import Image from 'next/image';
import Link from 'next/link';
import { Button } from '@/components/ui/button';
import {
  OGABASSEY_STOREFRONT_APP_STORE_URL,
  OGABASSEY_STOREFRONT_PLAY_STORE_URL,
} from '@/config/platform';
import { asRoute } from '@/lib/routes';
import styles from './ogabassey-holiday-home-banners.module.css';
import { OgabasseySantaSavingsEnrollment } from './ogabassey-santa-savings-enrollment';

export function OgabasseySantaSavingsDetails({
  pathPrefix,
  attribution,
}: {
  pathPrefix: string;
  attribution?: Record<string, string>;
}) {
  const now = new Date();
  return (
    <section
      aria-labelledby="santa-savings-heading"
      className="mx-auto max-w-4xl px-4 py-8 sm:px-6 sm:py-12"
    >
      <OgabasseySantaSavingsEnrollment
        initialPhase={getSantaSavingsEnrollmentPhase(now)}
        initialLetterPhase={getSantaHolidayState(now).phase}
        heroTitle={
          <>
            <h1
              id="santa-savings-heading"
              className="font-bold text-3xl sm:text-4xl"
            >
              Santa Savings Challenge
            </h1>
            <p className={`font-semibold ${styles.savingsDetailsSchedule}`}>
              December 7–25, 2026 · Lagos time
            </p>
          </>
        }
        heroArt={
          <Image
            src="/campaigns/santa-savings-illustration.webp"
            alt=""
            width={144}
            height={144}
            className="h-auto w-24 sm:w-36"
          />
        }
        joinSteps={
          <>
            <ol className="list-decimal space-y-2 pl-6">
              <li>
                Sign in to the Ogabassey app and open the challenge in Wallet.
              </li>
              <li>
                Choose your device and savings target, then create your plan.
              </li>
              <li>
                Verify your wallet if prompted. Transfer money to your savings
                wallet, then open your plan and confirm how much to save.
              </li>
              <li>
                Saving a little each day is one way to show Santa the effort
                behind your wish. You choose how often to save.
              </li>
            </ol>
            <h2 className="font-semibold text-xl">Savings and letter FAQs</h2>
            <div className="grid gap-3 sm:grid-cols-2">
              {SANTA_SAVINGS_GUIDE.map(({ title, description }) => (
                <div
                  key={title}
                  className="rounded-2xl border border-store-border p-4"
                >
                  <h3 className="font-semibold">{title}</h3>
                  <p className="mt-2 text-sm leading-6">{description}</p>
                </div>
              ))}
            </div>
          </>
        }
      >
        <div className="flex flex-wrap items-center gap-3">
          <Button
            asChild
            className="min-h-12 w-full rounded-full border-2 border-store-background-text bg-store-primary font-bold text-store-on-primary shadow-[3px_3px_0_var(--store-background-text)] hover:bg-store-primary/90 sm:w-auto"
          >
            <a
              aria-describedby="santa-savings-download-help"
              href={
                attribution
                  ? 'ogabassey://wallet/savings/santa?' +
                    new URLSearchParams(attribution).toString()
                  : 'ogabassey://wallet/savings/santa'
              }
            >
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
        <p className="text-sm" id="santa-savings-download-help">
          If the app doesn’t open, install it, then return to this page and tap
          “Open challenge in the app” again.
        </p>
        <Link
          className="inline-block font-medium underline"
          href={asRoute(`${pathPrefix}/black-friday#wishes`)}
          prefetch={false}
        >
          Santa campaign enquiries
        </Link>
      </OgabasseySantaSavingsEnrollment>
    </section>
  );
}
