import type { ReactElement } from 'react';
import { SafeHtml } from '@/components/ui/safe-html';
import type { SanitizedHtml } from '@/components/ui/sanitized-html';
import { linkDescription } from './description-links';
import { getDescriptionTargets } from './description-targets';

export const descriptionClassName =
  'ogabassey-pdp-tabs__rich-text prose max-w-none prose-headings:text-inherit prose-strong:text-inherit prose-table:text-sm';

export async function LinkedDescription({
  html,
  product,
  fallback,
}: {
  html: SanitizedHtml;
  product: { id: string | number; slug?: string; name: string };
  fallback: ReactElement;
}) {
  try {
    const linked = linkDescription(
      html,
      product,
      await getDescriptionTargets()
    );
    if (linked === html) return fallback;
    // Revalidate generated anchors at the existing SafeHtml boundary.
    return (
      <SafeHtml
        html={linked}
        className={`${descriptionClassName} ogabassey-linked-description`}
      />
    );
  } catch {
    return fallback;
  }
}
