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

export interface OtaUpdateCheckResult {
  isAvailable?: boolean;
  isRollBackToEmbedded?: boolean;
}

export const ALLOWED_STORE_URL_PROTOCOLS = new Set([
  'https:',
  'itms-apps:',
  'market:',
]);

export function hasNonEmptyText(
  value: string | null | undefined
): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

export function isSafeStoreUrl(
  value: string | null | undefined
): value is string {
  if (!hasNonEmptyText(value)) return false;
  try {
    const parsed = new URL(value.trim());
    return ALLOWED_STORE_URL_PROTOCOLS.has(parsed.protocol.toLowerCase());
  } catch {
    return false;
  }
}

export function resolvePolicyMetadata(
  value: string | null | undefined,
  isOtaEnabled: boolean
): string {
  if (hasNonEmptyText(value)) return value.trim();
  return isOtaEnabled ? '' : 'native-only';
}

export interface EvaluateMobileUpdatePolicyInput {
  checkForUpdateAsync: () => Promise<OtaUpdateCheckResult>;
  isOtaEnabled: boolean;
  onRejectedStoreUrl?: (
    kind: 'native-required' | 'native-recommended',
    storeUrl: string | null
  ) => void;
  otaReadyMessage: string;
  policy: MobileReleasePolicy;
}

/**
 * Resolve the highest-priority prompt from server release policy + Expo OTA check.
 * Priority order:
 * 1. `native-required` (hard floor with valid storeUrl; logs & fails open if invalid)
 * 2. `isRollBackToEmbedded` (emergency OTA rollback outranks soft native recommendation)
 * 3. `native-recommended` (soft nudge with valid storeUrl)
 * 4. `ota-available` (regular JS OTA update)
 */
export async function evaluateMobileUpdatePolicy(
  input: EvaluateMobileUpdatePolicyInput
): Promise<MobileUpdatePromptResult> {
  const { policy } = input;
  if (!policy.enabled) {
    return { kind: 'none' };
  }

  if (policy.nativeUpdateRequired) {
    if (!isSafeStoreUrl(policy.storeUrl)) {
      input.onRejectedStoreUrl?.('native-required', policy.storeUrl);
      return { kind: 'none' };
    }

    return {
      kind: 'native-required',
      message: policy.message ?? 'Install the latest app to continue.',
      storeUrl: policy.storeUrl.trim(),
    };
  }

  let otaUpdate: OtaUpdateCheckResult | null = null;
  if (input.isOtaEnabled) {
    try {
      otaUpdate = await input.checkForUpdateAsync();
    } catch {
      otaUpdate = null;
    }

    if (otaUpdate?.isRollBackToEmbedded) {
      return {
        isRollBackToEmbedded: true,
        kind: 'ota-available',
        message: input.otaReadyMessage,
      };
    }
  }

  if (policy.nativeUpdateRecommended) {
    if (!isSafeStoreUrl(policy.storeUrl)) {
      input.onRejectedStoreUrl?.('native-recommended', policy.storeUrl);
      return { kind: 'none' };
    }

    return {
      kind: 'native-recommended',
      message: policy.message ?? 'A newer app version is available.',
      storeUrl: policy.storeUrl.trim(),
    };
  }

  if (otaUpdate?.isAvailable) {
    return {
      isRollBackToEmbedded: false,
      kind: 'ota-available',
      message: input.otaReadyMessage,
    };
  }

  return { kind: 'none' };
}
