'use client';
import { measureChatgptFunnel } from '../chatgpt-ads/funnel';
import { trackSocialFunnel } from './track-social-funnel';

// Cart page impressions also call trackSocialFunnel, but aren't product views.
export function trackShoppingAction(
  ...args: [...Parameters<typeof trackSocialFunnel>, merchantId?: string]
) {
  measureChatgptFunnel(...args);
  trackSocialFunnel(args[0], args[1], args[2], args[3]);
}
