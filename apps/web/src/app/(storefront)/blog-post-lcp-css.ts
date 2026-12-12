import { compactStorefrontLcpCss } from './compact-storefront-lcp-css';

/**
 * Inline critical CSS for individual blog post LCP elements.
 * storefront-blog-post.css is loaded additively, so aspect-ratio, geometry,
 * border-radius, and title typography must live in the first-paint sheet
 * to reserve the 16:9 hero space and lock first-paint typography before
 * external CSS arrives.
 */
export const BLOG_POST_LCP_CSS = compactStorefrontLcpCss(`
[data-cwv-lcp-copy="blog-post"] {
  font-family: "Inter Fallback", Arial, Helvetica, sans-serif !important;
  font-size: 1.875rem !important;
  font-weight: 700 !important;
  line-height: 2.25rem !important;
  margin: 0 0 1rem !important;
}

@media (min-width: 768px) {
  [data-cwv-lcp-copy="blog-post"] {
    font-size: 2.25rem !important;
    line-height: 2.5rem !important;
  }
}

.ogabassey-blog-post-hero-frame {
  aspect-ratio: 16 / 9;
  border-radius: 1rem;
  margin-bottom: 2rem;
  overflow: hidden;
  position: relative;
}

.ogabassey-blog-post-hero-frame img {
  display: block;
  height: 100%;
  object-fit: cover;
  width: 100%;
}
@media (max-width: 767px) {
  .ogabassey-blog-article > main {
    padding-top: 0.75rem;
  }
  .ogabassey-blog-article > main > article {
    padding-block-start: 1rem;
  }
  .ogabassey-blog-article .ogabassey-blog-post-hero-frame {
    margin-bottom: 1rem;
  }
  .ogabassey-blog-article [data-cwv-lcp-copy="blog-post"] {
    font-size: 1.625rem !important;
    line-height: 2rem !important;
    margin-bottom: 0.5rem !important;
  }
}
`);
