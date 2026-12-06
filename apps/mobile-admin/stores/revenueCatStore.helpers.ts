import type {
  CustomerInfo,
  LogHandler,
  PurchasesOffering,
  PurchasesOfferings,
  PurchasesPackage,
} from 'react-native-purchases';
import { isRuntimePlatform } from '@/config/runtime-platform';

/** Typed interface for the subset of Purchases methods actually used in this store */
export interface PurchasesModule {
  configure(config: { apiKey: string }): void;
  isConfigured?: () => Promise<boolean>;
  getCustomerInfo(): Promise<CustomerInfo>;
  getOfferings(): Promise<PurchasesOfferings>;
  addCustomerInfoUpdateListener(
    listener: (info: CustomerInfo) => void
  ): (() => void) | undefined;
  removeCustomerInfoUpdateListener?: (
    listener: (info: CustomerInfo) => void
  ) => boolean | undefined;
  purchasePackage(
    aPackage: PurchasesPackage
  ): Promise<{ customerInfo: CustomerInfo }>;
  restorePurchases(): Promise<CustomerInfo>;
  setLogHandler(handler: LogHandler): void;
}

export const REVENUECAT_INITIAL_STATE = {
  currentOffering: null,
  customerInfo: null,
  error: null,
  isInitialized: false,
  isInitializing: false,
  isLoading: true,
  isPro: false,
};

export const REVENUECAT_READY_INIT_STATE = {
  error: null,
  isInitialized: true,
  isInitializing: false,
  isLoading: false,
};

export interface RevenueCatState {
  currentOffering: PurchasesOffering | null;
  customerInfo: CustomerInfo | null;
  isPro: boolean;
  isLoading: boolean;
  isInitializing: boolean;
  isInitialized: boolean;
  error: string | null;

  initialize: () => Promise<void>;
  purchasePackage: (
    pack: PurchasesPackage
  ) => Promise<
    | { isPro: boolean; status: 'success' }
    | { status: 'cancelled' }
    | { error: string; status: 'error' }
  >;
  restorePurchases: () => Promise<
    { isPro: boolean; status: 'success' } | { error: string; status: 'error' }
  >;
  reload: () => Promise<void>;
  cleanup: () => void;
}

interface DeviceModule {
  isDevice?: boolean;
}

export type RevenueCatFailureStage =
  | 'configure'
  | 'customer_info'
  | 'offerings'
  | 'purchase'
  | 'restore';

export interface RevenueCatErrorDetails {
  code?: number | string;
  message: string;
  readableErrorCode?: string;
  underlyingErrorMessage?: string;
}

const DEFAULT_SUBSCRIPTION_LOAD_ERROR = 'Plans are temporarily unavailable';
const DEFAULT_PURCHASE_ERROR =
  "We couldn't complete your purchase right now. Please try again.";
const DEFAULT_RESTORE_ERROR = 'Restore failed';
const UNKNOWN_ERROR_MESSAGE = 'Unknown RevenueCat error';
const TECHNICAL_ERROR_PATTERN =
  /native module|rnpurchases|setuppurchases|cannot read|undefined is not|null is not|turbo ?module|singleton/i;

function readNonEmptyString(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed ? trimmed : undefined;
}

function readErrorCode(value: unknown): number | string | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value;
  }
  return readNonEmptyString(value);
}

export function extractRevenueCatErrorDetails(
  error: unknown
): RevenueCatErrorDetails {
  if (error instanceof Error) {
    const record = error as Error & {
      code?: unknown;
      readableErrorCode?: unknown;
      underlyingErrorMessage?: unknown;
    };
    return {
      code: readErrorCode(record.code),
      message: readNonEmptyString(error.message) ?? UNKNOWN_ERROR_MESSAGE,
      readableErrorCode: readNonEmptyString(record.readableErrorCode),
      underlyingErrorMessage: readNonEmptyString(record.underlyingErrorMessage),
    };
  }

  if (typeof error === 'object' && error !== null) {
    const record = error as Record<string, unknown>;
    return {
      code: readErrorCode(record.code),
      message: readNonEmptyString(record.message) ?? UNKNOWN_ERROR_MESSAGE,
      readableErrorCode: readNonEmptyString(record.readableErrorCode),
      underlyingErrorMessage: readNonEmptyString(record.underlyingErrorMessage),
    };
  }

  return {
    message: readNonEmptyString(error) ?? UNKNOWN_ERROR_MESSAGE,
  };
}

export function formatRevenueCatUserError(
  stage: RevenueCatFailureStage,
  error?: unknown
): string {
  if (
    stage === 'configure' ||
    stage === 'customer_info' ||
    stage === 'offerings'
  ) {
    return DEFAULT_SUBSCRIPTION_LOAD_ERROR;
  }

  const { message } = extractRevenueCatErrorDetails(error);
  const hasUsableMessage =
    message !== UNKNOWN_ERROR_MESSAGE &&
    !TECHNICAL_ERROR_PATTERN.test(message) &&
    !message.includes('\n');

  if (stage === 'purchase') {
    return hasUsableMessage ? message : DEFAULT_PURCHASE_ERROR;
  }

  return hasUsableMessage ? message : DEFAULT_RESTORE_ERROR;
}

const PRO_ENTITLEMENT_KEYS = new Set([
  'baci - ecommerce website builder pro',
  'pro',
  'baci_pro',
  'premium',
  'all_features',
  'monthly',
  'yearly',
  'default',
]);

export function isProEntitlementKey(key: string): boolean {
  return PRO_ENTITLEMENT_KEYS.has(key.trim().toLowerCase());
}

export function isProFromInfo(info: CustomerInfo | null): boolean {
  if (!info) return false;

  const activeKeys = Object.keys(info.entitlements.active);
  const isPro = activeKeys.some(isProEntitlementKey);

  if (activeKeys.length > 0 && __DEV__) {
    console.log(
      '[RevenueCat] Active Entitlements:',
      activeKeys,
      'Is Pro:',
      isPro
    );
  }

  return isPro;
}

export async function shouldSkipNativePurchasesOnDevelopmentSimulator() {
  if (!__DEV__ || isRuntimePlatform('web')) {
    return false;
  }

  try {
    const deviceModule = (await import('expo-device')) as DeviceModule;
    return deviceModule.isDevice === false;
  } catch {
    return false;
  }
}

export function buildRevenueCatExceptionMetadata(
  stage: RevenueCatFailureStage,
  error: unknown,
  platform: string
) {
  const details = extractRevenueCatErrorDetails(error);
  return {
    details,
    exception: error instanceof Error ? error : new Error(details.message),
    properties: {
      feature: 'revenuecat',
      platform,
      revenuecat_code: details.code,
      revenuecat_readable_code: details.readableErrorCode,
      revenuecat_underlying_error: details.underlyingErrorMessage,
      stage,
    },
  };
}

export function resolveInitialRevenueCatResults(params: {
  customerInfoResult: PromiseSettledResult<CustomerInfo>;
  offeringsResult: PromiseSettledResult<PurchasesOfferings>;
  fallbackCustomerInfo: CustomerInfo | null;
  fallbackIsPro: boolean;
  preserveExistingCustomerInfo?: boolean;
  platform: string;
  onFailure: (
    stage: RevenueCatFailureStage,
    error: unknown,
    platform: string
  ) => void;
}) {
  const {
    customerInfoResult,
    offeringsResult,
    fallbackCustomerInfo,
    fallbackIsPro,
    preserveExistingCustomerInfo = false,
    platform,
    onFailure,
  } = params;

  const shouldApplyInitialCustomerInfo =
    !preserveExistingCustomerInfo && customerInfoResult.status === 'fulfilled';
  const customerInfo = shouldApplyInitialCustomerInfo
    ? customerInfoResult.value
    : fallbackCustomerInfo;
  const isPro = shouldApplyInitialCustomerInfo
    ? isProFromInfo(customerInfoResult.value)
    : fallbackIsPro;
  const currentOffering =
    offeringsResult.status === 'fulfilled'
      ? offeringsResult.value.current
      : null;

  if (customerInfoResult.status === 'rejected') {
    onFailure('customer_info', customerInfoResult.reason, platform);
  }
  if (offeringsResult.status === 'rejected') {
    onFailure('offerings', offeringsResult.reason, platform);
  }

  const error =
    offeringsResult.status === 'rejected'
      ? formatRevenueCatUserError('offerings', offeringsResult.reason)
      : !preserveExistingCustomerInfo &&
          customerInfoResult.status === 'rejected'
        ? formatRevenueCatUserError('customer_info', customerInfoResult.reason)
        : null;

  return { currentOffering, customerInfo, error, isPro };
}
