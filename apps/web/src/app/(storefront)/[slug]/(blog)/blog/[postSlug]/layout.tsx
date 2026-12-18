import '@/app/(storefront)/storefront-blog.css';
import '@/app/(storefront)/storefront-blog-post.css';
import '@/app/(storefront)/storefront-core.css';
import type { ReactNode } from 'react';
import { BLOG_POST_LCP_CSS } from '@/app/(storefront)/blog-post-lcp-css';

export default function StorefrontBlogPostCssLayout({
  children,
}: {
  children: ReactNode;
}) {
  return (
    <>
      <style href="storefront-blog-post-lcp" precedence="high">
        {BLOG_POST_LCP_CSS}
      </style>
      {children}
    </>
  );
}
