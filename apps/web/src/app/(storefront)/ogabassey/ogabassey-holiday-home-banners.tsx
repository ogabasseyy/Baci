'use client';

import { santaEmailAttribution } from '@baci/shared/lib/santa-email-attribution';
import type { getSantaHolidayState } from '@baci/shared/lib/santa-holiday';
import { ArrowRight, Info } from 'lucide-react';
import Image from 'next/image';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useSantaHolidayState } from '@/components/storefront/ogabassey/use-santa-holiday-state';
import { BLACK_FRIDAY_PATH } from '@/config/ogabassey-black-friday';
import { asRoute } from '@/lib/routes';
import { OgabasseyBlackFridayHomeLink } from './ogabassey-black-friday-home-link';
import styles from './ogabassey-holiday-home-banners.module.css';

export function OgabasseyHolidayHomeBanners({
  pathPrefix,
  initialState,
  hasFestiveDeals = false,
}: {
  pathPrefix: string;
  initialState?: ReturnType<typeof getSantaHolidayState>;
  hasFestiveDeals?: boolean;
}) {
  const { phase, showSavingsBanner } = useSantaHolidayState(true, initialState);

  const search = useSearchParams();
  const attribution = santaEmailAttribution(
    Object.fromEntries(
      ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content'].map((key) => [
        key,
        search?.getAll(key).length === 1 ? search.get(key) : null,
      ])
    )
  );
  const query = attribution
    ? `?${new URLSearchParams(attribution).toString()}`
    : '';

  if (phase === 'off') {
    return hasFestiveDeals ? (
      <OgabasseyBlackFridayHomeLink pathPrefix={pathPrefix} />
    ) : null;
  }

  return (
    <section aria-label="Holiday campaigns" className={styles.banners}>
      <Link
        className={`${styles.banner} ${styles.wishes}`}
        href={asRoute(`${pathPrefix}${BLACK_FRIDAY_PATH}${query}#wishes`)}
        prefetch={false}
      >
        <div className={styles.copy}>
          <h2>{phase === 'coming' ? 'Santa Is Coming' : 'Christmas Wishes'}</h2>
          {phase === 'coming' ? (
            <p>Santa starts taking wishes on December 25.</p>
          ) : null}
          <span className={styles.action}>
            {phase === 'coming' ? (
              <>
                <Info aria-hidden="true" size={16} /> About the campaign
              </>
            ) : (
              <>
                Send your wish to Santa{' '}
                <ArrowRight aria-hidden="true" size={16} />
              </>
            )}
          </span>
        </div>
        <Image src="/african-santa-head.svg" alt="" width={112} height={112} />
      </Link>
      {showSavingsBanner ? (
        <Link
          className={`${styles.banner} ${styles.savings}`}
          href={asRoute(`${pathPrefix}/santa-savings${query}`)}
          prefetch={false}
        >
          <div className={styles.copy}>
            <h2>Santa Savings Challenge</h2>
            <p>
              Save for your next device from December 7 through 25, Lagos time.
            </p>
            <span className={styles.action}>
              Explore the challenge <ArrowRight aria-hidden="true" size={16} />
            </span>
          </div>
          <Image
            src="/campaigns/santa-savings-illustration.webp"
            alt=""
            width={120}
            height={120}
          />
        </Link>
      ) : null}
      <Link
        className={`${styles.banner} ${styles.quiz}`}
        href={asRoute(`${pathPrefix}/quiz`)}
        prefetch={false}
      >
        <div className={styles.copy}>
          <h2>Santa’s SuperQuiz</h2>
          <p>Free to play • 18+ • No purchase needed</p>
          <span className={styles.action}>
            See how to win <ArrowRight aria-hidden="true" size={16} />
          </span>
        </div>
        <Image src="/campaigns/superquiz.png" alt="" width={112} height={112} />
      </Link>
    </section>
  );
}
