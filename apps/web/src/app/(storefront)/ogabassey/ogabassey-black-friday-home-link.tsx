import { Gift } from 'lucide-react';
import Link from 'next/link';
import { BLACK_FRIDAY_PATH } from '@/config/ogabassey-black-friday';
import { asRoute } from '@/lib/routes';
import styles from './ogabassey-black-friday-home-link.module.css';

export function OgabasseyBlackFridayHomeLink({
  pathPrefix,
}: {
  pathPrefix: string;
}) {
  return (
    <div className="mx-auto my-5 max-w-7xl px-4 sm:px-6">
      <Link
        aria-label="Santa is Coming — Shop festive deals"
        className={styles.banner}
        href={asRoute(`${pathPrefix}${BLACK_FRIDAY_PATH}`)}
        prefetch={false}
      >
        <div className={styles.content}>
          <span className={styles.title}>
            Santa is <span>Coming</span>
          </span>
          <span className={styles.action} aria-hidden="true">
            <Gift className="h-4 w-4" />
            Shop festive deals →
          </span>
        </div>
        {/* biome-ignore lint/performance/noImgElement: Decorative Santa SVG asset */}
        <img
          src="/african-santa-head.svg"
          alt=""
          aria-hidden="true"
          width={144}
          height={144}
          className={styles.santaIcon}
        />
      </Link>
    </div>
  );
}
