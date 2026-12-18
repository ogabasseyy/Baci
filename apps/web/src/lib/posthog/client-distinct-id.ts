import { normalizePostHogDistinctId } from '@baci/shared/contracts';
import { getPostHogBrowserEnv } from '@/lib/posthog/config';
import {
  hasPostHogOptedOut,
  readPostHogPersistedIdentity,
} from '@/lib/posthog/persisted-identity';

let liveDistinctIdReader: (() => string | undefined) | null = null;

/**
 * Registers the active `posthog-js` distinct-ID reader after lazy SDK init so
 * non-SDK checkout modules can read the browser's funnel identity without
 * statically importing `posthog-js`.
 */
export function registerPostHogClientDistinctIdReader(
  reader: (() => string | undefined) | null
): void {
  liveDistinctIdReader = reader;
}

export function getPostHogClientDistinctId(): string | undefined {
  const projectToken =
    getPostHogBrowserEnv().NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN?.trim();

  if (projectToken && hasPostHogOptedOut(projectToken)) {
    return undefined;
  }

  try {
    const liveDistinctId = normalizePostHogDistinctId(liveDistinctIdReader?.());
    if (liveDistinctId) {
      return liveDistinctId;
    }
  } catch {
    // Ignore SDK reader failures and fall back to persisted storage.
  }

  if (!projectToken) {
    return undefined;
  }

  return normalizePostHogDistinctId(
    readPostHogPersistedIdentity(projectToken).distinctId
  );
}
