import { PLATFORM_COMPARISON_PAGES } from './platform-comparison-pages';
import { PLATFORM_VERTICAL_PAGES } from './platform-vertical-pages';

export const STATIC_SITEMAP_PAGES = [
  { path: '/', changeFreq: 'weekly' as const, priority: 1.0 },
  { path: '/pricing', changeFreq: 'weekly' as const, priority: 0.9 },
  { path: '/features', changeFreq: 'monthly' as const, priority: 0.8 },
  { path: '/developers', changeFreq: 'monthly' as const, priority: 0.75 },
  { path: '/about', changeFreq: 'monthly' as const, priority: 0.7 },
  { path: '/contact', changeFreq: 'monthly' as const, priority: 0.6 },
  { path: '/blog', changeFreq: 'daily' as const, priority: 0.8 },
  { path: '/demo', changeFreq: 'monthly' as const, priority: 0.7 },
  ...PLATFORM_VERTICAL_PAGES.map((page) => ({
    path: `/for/${page.slug}`,
    changeFreq: 'monthly' as const,
    priority: 0.85,
  })),
  ...PLATFORM_COMPARISON_PAGES.map((page) => ({
    path: `/compare/${page.slug}`,
    changeFreq: 'monthly' as const,
    priority: 0.85,
  })),
  { path: '/terms', changeFreq: 'yearly' as const, priority: 0.3 },
  { path: '/privacy', changeFreq: 'yearly' as const, priority: 0.3 },
] as const;
