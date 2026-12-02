import { shouldDeferMobileUpdatePrompt } from './mobile-update-route-safety';

export interface MobileReleasePolicy {
  enabled: boolean;
  latestNativeVersion: string | null;
  message: string | null;
  minNativeVersion: string | null;
  nativeUpdateRecommended: boolean;
  nativeUpdateRequired: boolean;
  storeUrl: string | null;
}

export type MobileUpdatePrompt =
  | {
      kind: 'native-recommended' | 'native-required';
      message: string;
      storeUrl: string | null;
    }
  | {
      isRollBackToEmbedded?: boolean;
      kind: 'ota-available';
      message: string;
    };

export type MobileUpdatePromptResult =
  | MobileUpdatePrompt
  | { kind: 'deferred' | 'none' };

type SupportedPlatform = 'android' | 'ios';

interface ResolveMobileUpdatePromptInput {
  apiBaseUrl: string;
  buildNumber: string | null | undefined;
  channel: string | null | undefined;
  checkForUpdateAsync: () => Promise<{
    isAvailable?: boolean;
    isRollBackToEmbedded?: boolean;
  }>;
  fetchPolicy?: (url: string) => Promise<MobileReleasePolicy>;
  isOtaEnabled: boolean;
  nativeVersion: string | null | undefined;
  pathname: string | null | undefined;
  platform: SupportedPlatform | string;
  runtimeVersion: string | null | undefined;
}

const ALLOWED_STORE_URL_PROTOCOLS = new Set([
  'https:',
  'itms-apps:',
  'market:',
]);

function hasText(value: string | null | undefined): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

export function isSafeStoreUrl(
  value: string | null | undefined
): value is string {
  if (!hasText(value)) return false;
  try {
    const parsed = new URL(value.trim());
    return ALLOWED_STORE_URL_PROTOCOLS.has(parsed.protocol.toLowerCase());
  } catch {
    return false;
  }
}

function resolvePolicyMetadata(
  value: string | null | undefined,
  isOtaEnabled: boolean
) {
  if (hasText(value)) return value.trim();
  return isOtaEnabled ? '' : 'native-only';
}

function buildReleasePolicyUrl(input: ResolveMobileUpdatePromptInput) {
  const url = new URL('/api/mobile/release-policy', input.apiBaseUrl);
  url.searchParams.set('app', 'storefront');
  url.searchParams.set('platform', input.platform);
  url.searchParams.set(
    'runtimeVersion',
    resolvePolicyMetadata(input.runtimeVersion, input.isOtaEnabled)
  );
  url.searchParams.set('nativeVersion', input.nativeVersion ?? '');
  url.searchParams.set('buildNumber', input.buildNumber ?? '');
  url.searchParams.set(
    'channel',
    resolvePolicyMetadata(input.channel, input.isOtaEnabled)
  );
  return url.toString();
}

export async function fetchMobileReleasePolicy(url: string) {
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`Release policy request failed: ${response.status}`);
  }
  return (await response.json()) as MobileReleasePolicy;
}

export async function resolveMobileUpdatePrompt(
  input: ResolveMobileUpdatePromptInput
): Promise<MobileUpdatePromptResult> {
  if (shouldDeferMobileUpdatePrompt(input.pathname)) {
    return { kind: 'deferred' };
  }

  if (input.platform !== 'android' && input.platform !== 'ios') {
    return { kind: 'none' };
  }

  if (
    !hasText(input.apiBaseUrl) ||
    !hasText(input.nativeVersion) ||
    !hasText(input.buildNumber)
  ) {
    return { kind: 'none' };
  }

  if (
    input.isOtaEnabled &&
    (!hasText(input.runtimeVersion) || !hasText(input.channel))
  ) {
    return { kind: 'none' };
  }

  try {
    const policy = await (input.fetchPolicy ?? fetchMobileReleasePolicy)(
      buildReleasePolicyUrl(input)
    );

    if (!policy.enabled) {
      return { kind: 'none' };
    }

    if (policy.nativeUpdateRequired) {
      if (!isSafeStoreUrl(policy.storeUrl)) {
        return { kind: 'none' };
      }

      return {
        kind: 'native-required',
        message: policy.message ?? 'Install the latest app to continue.',
        storeUrl: policy.storeUrl.trim(),
      };
    }

    if (policy.nativeUpdateRecommended) {
      if (!isSafeStoreUrl(policy.storeUrl)) {
        return { kind: 'none' };
      }

      return {
        kind: 'native-recommended',
        message: policy.message ?? 'A newer app version is available.',
        storeUrl: policy.storeUrl.trim(),
      };
    }

    if (!input.isOtaEnabled) {
      return { kind: 'none' };
    }

    const update = await input.checkForUpdateAsync();
    if (update.isAvailable || update.isRollBackToEmbedded) {
      return {
        isRollBackToEmbedded: Boolean(update.isRollBackToEmbedded),
        kind: 'ota-available',
        message: 'A faster version of Ogabassey is ready.',
      };
    }
    return { kind: 'none' };
  } catch {
    return { kind: 'none' };
  }
}
