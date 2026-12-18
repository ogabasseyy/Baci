import {
  getStorefrontCrawlDiscoveryPages,
  STOREFRONT_CRAWL_DISCOVERY_BLOG_EDGE_PAGES,
  STOREFRONT_CRAWL_DISCOVERY_BLOG_MAX_LINKS,
  STOREFRONT_CRAWL_DISCOVERY_BLOG_PAGE_LIMIT,
} from '@/lib/storefront-pagination';

interface BlogCrawlDiscoveryLinksProps {
  buildHref: (page: number) => string;
  currentPage: number;
  label: string;
  pageLabel: string;
  totalPages: number;
  allPagesThreshold?: number;
  className?: string;
  maxLinks?: number;
}

function countReservedBlogCrawlSlots(
  totalPages: number,
  currentPage: number
): number {
  const safeTotalPages = Math.max(1, totalPages);
  const safeCurrentPage = Math.min(
    Math.max(1, Number.isInteger(currentPage) ? currentPage : 1),
    safeTotalPages
  );
  const reserved = new Set<number>();
  const edgePages = Math.min(
    safeTotalPages,
    STOREFRONT_CRAWL_DISCOVERY_BLOG_EDGE_PAGES
  );
  for (let page = 1; page <= edgePages; page++) {
    reserved.add(page);
    reserved.add(safeTotalPages - page + 1);
  }
  for (
    let page = Math.max(1, safeCurrentPage - 1);
    page <= Math.min(safeTotalPages, safeCurrentPage + 1);
    page++
  ) {
    reserved.add(page);
  }
  return reserved.size;
}

function getBlogCrawlJumpInterval(
  totalPages: number,
  currentPage: number,
  maxLinks: number
): number {
  if (totalPages <= 30) {
    return 5;
  }

  const reservedSlots = countReservedBlogCrawlSlots(totalPages, currentPage);
  const availableJumpSlots = Math.max(1, maxLinks - reservedSlots);
  if (totalPages <= availableJumpSlots * 10 + 10) {
    return 10;
  }

  return Math.ceil(totalPages / (availableJumpSlots + 1) / 5) * 5;
}

export function BlogCrawlDiscoveryLinks({
  buildHref,
  currentPage,
  label,
  pageLabel,
  totalPages,
  allPagesThreshold = STOREFRONT_CRAWL_DISCOVERY_BLOG_PAGE_LIMIT,
  className = 'w-full border-t border-border/70 pt-4 text-center',
  maxLinks = STOREFRONT_CRAWL_DISCOVERY_BLOG_MAX_LINKS,
}: BlogCrawlDiscoveryLinksProps) {
  const pages = getStorefrontCrawlDiscoveryPages({
    totalPages,
    currentPage,
    allPagesThreshold,
    maxPages: maxLinks,
    edgePageCount: STOREFRONT_CRAWL_DISCOVERY_BLOG_EDGE_PAGES,
    jumpInterval: getBlogCrawlJumpInterval(totalPages, currentPage, maxLinks),
  });

  if (pages.length === 0) {
    return null;
  }

  return (
    <div className={className}>
      <p className="text-xs font-semibold uppercase text-muted-foreground">
        {label}
      </p>
      <div className="mt-3 flex flex-wrap justify-center gap-x-3 gap-y-2">
        {pages.map((page) => (
          <a
            key={page}
            href={buildHref(page)}
            className="text-xs font-medium text-primary underline-offset-4 hover:underline"
          >
            {pageLabel} {page}
          </a>
        ))}
      </div>
    </div>
  );
}
