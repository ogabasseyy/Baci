import type { ReactNode } from 'react';
import { DeferredAdUnit } from '@/components/storefront/ogabassey/components/deferred-ad-unit';

export function renderOgabasseyBlogInlineAdSlot(
  postId: string,
  enabled: boolean,
  slotIndex = 0
): ReactNode | undefined {
  if (!enabled) {
    return undefined;
  }

  const slotInstance =
    slotIndex > 0
      ? `blog-post-inline-${postId}-${slotIndex + 1}`
      : `blog-post-inline-${postId}`;

  return (
    <DeferredAdUnit
      activateOnInteraction
      activateOnScroll
      deferInteractionActivationUntilNextPaint
      placementKey="BLOG_SIDEBAR"
      slotInstance={slotInstance}
      slotTargeting={{
        slot_position: `blog_in_article_${slotIndex + 1}`,
      }}
      timeoutMs={0}
    />
  );
}
