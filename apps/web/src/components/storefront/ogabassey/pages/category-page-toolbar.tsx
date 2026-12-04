'use client';

import { ChevronRight, Filter, LayoutGrid, Leaf, List } from 'lucide-react';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { asRoute } from '@/lib/routes';
import styles from './category-page.module.css';

interface CategoryPageToolbarProps {
  basePath: string;
  featured?: ReactNode;
  displayTitle: string;
  paginationProductCount: number;
  /** Demote when a parent route already committed the page H1. */
  titleHeading?: 'h1' | 'h2';
  viewMode: 'grid' | 'list';
  onViewModeChange: (mode: 'grid' | 'list') => void;
  canShowFilters: boolean;
  onOpenMobileFilter: () => void;
}

/**
 * Breadcrumb, page heading, results count, grid/list toggle and the mobile
 * filter trigger. Extracted from CategoryPage as a presentational sub-component
 * (no derivation logic) to keep the page component under the 300-line budget.
 */
export function CategoryPageToolbar({
  basePath,
  featured,
  displayTitle,
  paginationProductCount,
  titleHeading = 'h1',
  viewMode,
  onViewModeChange,
  canShowFilters,
  onOpenMobileFilter,
}: CategoryPageToolbarProps) {
  const Title = titleHeading === 'h2' ? 'h2' : 'h1';
  return (
    <>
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

      <div className="mx-auto px-4 md:px-6 mb-4">
        <div className={styles.toolbar}>
          <p className="text-sm font-semibold">
            {paginationProductCount} results found
          </p>

          {/* View Mode & Mobile Filter Toggle */}
          <div className="flex items-center gap-2">
            <div className="hidden md:flex items-center bg-store-background rounded-xl p-1 border border-store-background-text/15">
              <button
                type="button"
                aria-label="Grid view"
                aria-pressed={viewMode === 'grid'}
                onClick={() => onViewModeChange('grid')}
                className={`inline-flex min-h-11 min-w-11 items-center justify-center p-2 rounded-md transition-colors ${viewMode === 'grid' ? 'bg-store-background-text/10 text-store-background-text shadow-sm' : 'text-store-background-text/60 hover:text-store-background-text/80'}`}
              >
                <LayoutGrid size={18} />
              </button>
              <button
                type="button"
                aria-label="List view"
                aria-pressed={viewMode === 'list'}
                onClick={() => onViewModeChange('list')}
                className={`inline-flex min-h-11 min-w-11 items-center justify-center p-2 rounded-md transition-colors ${viewMode === 'list' ? 'bg-store-background-text/10 text-store-background-text shadow-sm' : 'text-store-background-text/60 hover:text-store-background-text/80'}`}
              >
                <List size={18} />
              </button>
            </div>

            {canShowFilters && (
              <button
                type="button"
                onClick={onOpenMobileFilter}
                className="flex items-center gap-2 rounded-xl bg-store-primary px-4 py-2.5 text-sm font-bold text-store-primary-text min-h-11 lg:hidden"
              >
                <Filter size={16} /> Filters
              </button>
            )}
          </div>
        </div>
      </div>
    </>
  );
}
