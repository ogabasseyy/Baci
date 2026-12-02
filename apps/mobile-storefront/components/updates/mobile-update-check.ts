import {
  evaluateMobileUpdatePolicy,
  hasNonEmptyText,
  isSafeStoreUrl,
  type MobileReleasePolicy,
  type MobileUpdatePrompt,
  type MobileUpdatePromptResult,
  type OtaUpdateCheckResult,
  resolvePolicyMetadata,
} from '@baci/shared';
import { shouldDeferMobileUpdatePrompt } from './mobile-update-route-safety';

export {
  isSafeStoreUrl,
  type MobileReleasePolicy,
  type MobileUpdatePrompt,
  type MobileUpdatePromptResult,
};

type SupportedPlatform = 'android' | 'ios';

interface ResolveMobileUpdatePromptInput {
  apiBaseUrl: string;
  buildNumber: string | null | undefined;
  channel: string | null | undefined;
  checkForUpdateAsync: () => Promise<OtaUpdateCheckResult>;
  fetchPolicy?: (url: string) => Promise<MobileReleasePolicy>;
  isOtaEnabled: boolean;
  nativeVersion: string | null | undefined;
  onRejectedStoreUrl?: (
    kind: 'native-required' | 'native-recommended',
    storeUrl: string | null
  ) => void;
  pathname: string | null | undefined;
  platform: SupportedPlatform | string;
  runtimeVersion: string | null | undefined;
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
    !hasNonEmptyText(input.apiBaseUrl) ||
    !hasNonEmptyText(input.nativeVersion) ||
    !hasNonEmptyText(input.buildNumber)
  ) {
    return { kind: 'none' };
  }

  if (
    input.isOtaEnabled &&
    (!hasNonEmptyText(input.runtimeVersion) || !hasNonEmptyText(input.channel))
  ) {
    return { kind: 'none' };
  }

  try {
    const policy = await (input.fetchPolicy ?? fetchMobileReleasePolicy)(
      buildReleasePolicyUrl(input)
    );

    return await evaluateMobileUpdatePolicy({
      checkForUpdateAsync: input.checkForUpdateAsync,
      isOtaEnabled: input.isOtaEnabled,
      onRejectedStoreUrl: input.onRejectedStoreUrl,
      otaReadyMessage: 'A faster version of Ogabassey is ready.',
      policy,
    });
  } catch {
    return { kind: 'none' };
  }
}
