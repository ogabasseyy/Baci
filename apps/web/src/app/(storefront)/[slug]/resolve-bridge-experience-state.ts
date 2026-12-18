import type { StorefrontShellSnapshot } from '@/hooks/merchant/types';
import { loadPublishedExperience } from '@/lib/experience/published-manifest';
import { getExperienceStorefrontRuntime } from '@/lib/experience/storefront-runtime';
import type { StorefrontBridgeExperienceState } from './storefront-shell-bridge-context';

/** Resolves published Experience route ownership state for the streamed layout bridge. */
export async function resolveBridgeExperienceState(
  merchant: StorefrontShellSnapshot['merchant']
): Promise<StorefrontBridgeExperienceState> {
  if (!getExperienceStorefrontRuntime()) {
    return { status: 'none' };
  }

  try {
    const experience = await loadPublishedExperience(merchant);
    return experience
      ? { status: 'ready', routes: experience.routes }
      : { status: 'none' };
  } catch {
    return { status: 'unavailable' };
  }
}
