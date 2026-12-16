import type { Metadata } from 'next';
import type { SeoIndexingDecision } from './seo-indexing-decision';
import { toNextRobotsMetadata } from './to-next-robots-metadata';

export function toBlogPostRobotsMetadata(
  decision: SeoIndexingDecision
): Metadata['robots'] {
  if (!decision.index) {
    return toNextRobotsMetadata(decision);
  }

  return {
    index: true,
    follow: true,
    'max-image-preview': 'large',
    'max-snippet': -1,
    'max-video-preview': -1,
  };
}
