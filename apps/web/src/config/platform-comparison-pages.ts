import { GLOBAL_COMPARISON_PAGES } from './platform-comparison-global-data';
import { LOCAL_COMPARISON_PAGES } from './platform-comparison-local-data';
import type { PlatformLandingFaq } from './platform-vertical-pages';

export interface PlatformComparisonRow {
  feature: string;
  baci: string;
  competitor: string;
}

export interface PlatformComparisonPage {
  slug: string;
  competitorName: string;
  lastVerified: string;
  metaTitle: string;
  metaDescription: string;
  heroEyebrow: string;
  heroTitle: string;
  heroSubtitle: string;
  verdict: string;
  rows: readonly PlatformComparisonRow[];
  whenToChooseBaci: readonly string[];
  whenToChooseCompetitor: readonly string[];
  faqs: readonly PlatformLandingFaq[];
}

export const PLATFORM_COMPARISON_PAGES: readonly PlatformComparisonPage[] = [
  LOCAL_COMPARISON_PAGES[0],
  GLOBAL_COMPARISON_PAGES[0],
  LOCAL_COMPARISON_PAGES[1],
  LOCAL_COMPARISON_PAGES[2],
  GLOBAL_COMPARISON_PAGES[1],
];

export function getPlatformComparisonPage(
  slug: string
): PlatformComparisonPage | undefined {
  return PLATFORM_COMPARISON_PAGES.find((page) => page.slug === slug);
}
