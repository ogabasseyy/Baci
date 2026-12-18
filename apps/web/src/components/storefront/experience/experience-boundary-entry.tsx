'use client';

import type { PublicBootstrap } from '@baci/shared/experience';
import { lazy, type ReactNode, Suspense } from 'react';
import type { ExperienceBoundaryData } from '@/lib/experience/storefront-runtime';

const ExperienceRouteBoundary = lazy(() =>
  import('./ExperienceRouteBoundary').then((mod) => ({
    default: mod.ExperienceRouteBoundary,
  }))
);

const ExperienceEngineFallback = lazy(() =>
  import('./ExperienceEngineFallback').then((mod) => ({
    default: mod.ExperienceEngineFallback,
  }))
);

/**
 * Lazy client boundary entry so ExperienceRouteBoundary and
 * ExperienceEngineFallback stay out of native storefront initial JS chunks.
 */
export function ExperienceBoundaryEntry({
  bootstrap,
  canonicalBase,
  data,
  merchantId,
  semanticFallback,
  title,
}: {
  bootstrap: PublicBootstrap;
  canonicalBase: string;
  data: ExperienceBoundaryData;
  merchantId: string;
  semanticFallback: ReactNode;
  title: string;
}) {
  return (
    <Suspense fallback={semanticFallback}>
      <ExperienceRouteBoundary
        data={data}
        fallback={
          <>
            {semanticFallback}
            <ExperienceEngineFallback
              bootstrap={bootstrap}
              canonicalBase={canonicalBase}
              merchantId={merchantId}
              title={title}
            />
          </>
        }
      />
    </Suspense>
  );
}
