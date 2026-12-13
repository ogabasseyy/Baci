import Image from 'next/image';
import {
  OGABASSEY_STOREFRONT_APP_STORE_URL,
  OGABASSEY_STOREFRONT_PLAY_STORE_URL,
} from '@/config/platform';

const APP_STORE_BADGE_SRC = '/badges/app-store-black.svg';
const GOOGLE_PLAY_BADGE_SRC = '/badges/google-play.svg';

export function AppStoreBadges() {
  return (
    <div className="flex flex-wrap gap-2">
      {OGABASSEY_STOREFRONT_APP_STORE_URL ? (
        <a
          href={OGABASSEY_STOREFRONT_APP_STORE_URL}
          target="_blank"
          rel="noopener noreferrer"
          aria-label="Download on the App Store"
          className="inline-flex min-h-6 min-w-6 items-center justify-center transition-opacity hover:opacity-90"
        >
          <Image
            src={APP_STORE_BADGE_SRC}
            alt="Download on the App Store"
            width={120}
            height={40}
            className="h-10 w-[120px]"
          />
        </a>
      ) : null}
      <a
        href={OGABASSEY_STOREFRONT_PLAY_STORE_URL}
        target="_blank"
        rel="noopener noreferrer"
        aria-label="Get it on Google Play"
        className="inline-flex min-h-6 min-w-6 items-center justify-center transition-opacity hover:opacity-90"
      >
        <Image
          src={GOOGLE_PLAY_BADGE_SRC}
          alt="Get it on Google Play"
          width={135}
          height={40}
          className="h-10 w-[135px]"
        />
      </a>
    </div>
  );
}
