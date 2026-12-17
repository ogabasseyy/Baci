import styles from '@/components/storefront/ogabassey/pages/category-page.module.css';

/**
 * Compact status line shown under the committed category hero while the
 * interactive toolbar, product grid, and hub sections stream in.
 */
export function CategoryListingStreamFallback() {
  return (
    <div
      role="status"
      aria-label="Loading product listing"
      aria-live="polite"
      className={`${styles.page} px-4 py-8 text-sm text-store-background-text md:px-6`}
    >
      Loading product listing
    </div>
  );
}
