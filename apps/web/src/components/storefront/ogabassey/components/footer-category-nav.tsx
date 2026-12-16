import Link from 'next/link';
import type { CategoryNavItem } from '@/lib/cached-categories';
import { asRoute } from '@/lib/routes';
import {
  buildFooterCategoryLinks,
  type SemanticFooterLink,
} from '../build-footer-category-links';

interface FooterCategoryNavProps {
  merchantId?: string;
  basePath: string;
  categoryLinks?: readonly SemanticFooterLink[];
  footerLinkClassName: string;
  navigationCategories?: readonly CategoryNavItem[] | null;
}

export function FooterCategoryNav({
  basePath,
  merchantId,
  categoryLinks,
  footerLinkClassName,
  navigationCategories,
}: FooterCategoryNavProps) {
  const resolvedCategoryLinks =
    categoryLinks ??
    buildFooterCategoryLinks(navigationCategories, undefined, merchantId);

  if (resolvedCategoryLinks.length === 0) {
    return null;
  }

  return (
    <nav
      aria-label="Shop Categories"
      className="mb-6 border-store-border/40 border-b pb-4"
    >
      <h3 className="mb-3 font-bold text-current text-sm uppercase tracking-wider">
        Shop Categories
      </h3>
      <ul className="flex flex-wrap gap-x-6 gap-y-2 text-current/65 text-xs">
        {resolvedCategoryLinks.map(([label, path]) => (
          <li key={path}>
            <Link
              href={asRoute(`${basePath}${path}`)}
              prefetch={false}
              className={footerLinkClassName}
            >
              {label}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
