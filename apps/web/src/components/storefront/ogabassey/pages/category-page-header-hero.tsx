import { ChevronRight, Leaf } from 'lucide-react';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { asRoute } from '@/lib/routes';
import styles from './category-page.module.css';

interface CategoryPageHeaderHeroProps {
  basePath: string;
  featured?: ReactNode;
  displayTitle: string;
  /** Demote when a parent route already committed the page H1. */
  titleHeading?: 'h1' | 'h2';
}

/**
 * Server-safe breadcrumb, category intro, and featured carousel slot.
 * Rendered directly by CategoryPageToolbar or committed in the static shell
 * ahead of Suspense-streamed category controls and product grids.
 */
export function CategoryPageHeaderHero({
  basePath,
  featured,
  displayTitle,
  titleHeading = 'h1',
}: CategoryPageHeaderHeroProps) {
  const Title = titleHeading === 'h2' ? 'h2' : 'h1';

  return (
    <div className="mx-auto px-4 md:px-6 mb-4">
      <nav
        aria-label="Breadcrumb"
        className="overflow-x-auto whitespace-nowrap text-sm text-store-background-text/70"
      >
        <ol className="flex items-center">
          <li>
            <Link
              href={asRoute(basePath || '/')}
              prefetch={false}
              className="transition-colors hover:text-store-primary"
            >
              Home
            </Link>
          </li>
          <li className="flex items-center">
            <ChevronRight size={16} className="mx-2" aria-hidden="true" />
            <span
              aria-current="page"
              className="font-medium text-store-background-text"
            >
              {displayTitle}
            </span>
          </li>
        </ol>
      </nav>

      <div className={styles.featureRow}>
        <div className={styles.intro}>
          <p className={styles.kicker}>Shop the collection</p>
          <Title className={styles.title}>{displayTitle}</Title>
          <p className={styles.subtitle}>
            Find the tech for your next chapter.
          </p>
          <p className={styles.sustainability}>
            <Leaf size={16} aria-hidden="true" /> More possibilities. Less
            e-waste.
          </p>
        </div>
        {featured && <div className={styles.featured}>{featured}</div>}
      </div>
    </div>
  );
}
