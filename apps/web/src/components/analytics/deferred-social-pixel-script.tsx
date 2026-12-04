import { type ComponentType, lazy, Suspense } from 'react';
import { logger } from '@/lib/logger';
import type { SocialPixelScriptProps } from './social-pixel-scripts';

const SocialPixelScript = lazy<ComponentType<SocialPixelScriptProps>>(
  async () => {
    try {
      return await import('./social-pixel-scripts');
    } catch (error) {
      logger.warn({
        message: 'Failed to load social pixel scripts',
        error: error instanceof Error ? error.message : String(error),
      });
      return { default: () => null };
    }
  }
);

export function DeferredSocialPixelScript(props: SocialPixelScriptProps) {
  return (
    <Suspense fallback={null}>
      <SocialPixelScript {...props} />
    </Suspense>
  );
}
