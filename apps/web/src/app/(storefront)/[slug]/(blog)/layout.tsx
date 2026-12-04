import '@/app/(storefront)/storefront-core.css';
import '@/app/(storefront)/storefront-blog.css';
import '@/app/(storefront)/storefront-blog-theme.css';
import type { ReactNode } from 'react';
import { StorefrontRouteAppearance } from '@/app/(storefront)/storefront-route-appearance';

// Match utility routes: the parent [slug] request boundary otherwise hides
// leaf loading.tsx during instant static-shell validation, so /blog paints
// "Loading storefront chrome" instead of the featured LCP copy.
export const unstable_instant = false;

// Next.js layouts do not receive searchParams and do not rerender on query
// navigation (https://nextjs.org/docs/app/api-reference/file-conventions/layout).
// Both filtered and unfiltered listings need their scoped styles on first
// paint. Waiting for input leaves passive visitors with unstyled content.
export default async function StorefrontBlogCssLayout({
  children,
  params,
}: {
  children: ReactNode;
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  return (
    <StorefrontRouteAppearance identifier={slug}>
      {children}
    </StorefrontRouteAppearance>
  );
}
