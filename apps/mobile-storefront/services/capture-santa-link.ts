import { santaEmailAttribution } from '@baci/shared/lib/santa-email-attribution';
import { trackEvent } from './analytics-core';
export function captureSantaLink(params: Record<string, unknown>) {
  const source = santaEmailAttribution(params);
  if (!source) return;
  try {
    trackEvent('santa_campaign_opened', source, { flush: true });
  } catch {
    /* A link must work even if analytics cannot initialize. */
  }
}
