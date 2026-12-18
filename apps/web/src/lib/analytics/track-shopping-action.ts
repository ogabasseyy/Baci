'use client';
import { measureChatgptFunnel } from '../chatgpt-ads/pixel-client';
import { trackSocialFunnel } from './track-social-funnel';

// Cart page impressions also call trackSocialFunnel, but aren't product views.
export function trackShoppingAction(
  ...args: Parameters<typeof trackSocialFunnel>
) {
  measureChatgptFunnel(...args);
  trackSocialFunnel(...args);
}
