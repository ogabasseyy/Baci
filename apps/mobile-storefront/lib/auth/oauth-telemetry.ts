import { recordCrashBreadcrumb } from '@/lib/crash-diagnostics';
import { trackEvent } from '@/services/analytics-core';

export type OAuthProvider = 'google' | 'apple';
export type OAuthLaunchMode =
  | 'auth_session'
  | 'custom_tabs'
  | 'external_linking';
export type OAuthEntryPoint = 'store' | 'callback';
export type OAuthCancelStage = 'browser_cancelled' | 'provider_cancelled';
export type OAuthFailureStage =
  | 'oauth_url'
  | 'browser_result'
  | 'provider_error'
  | 'missing_code'
  | 'code_exchange'
  | 'missing_user'
  | 'unexpected';

export interface OAuthLaunchMetadata {
  browserPackage?: string;
  candidateCount?: number;
  launchMode: OAuthLaunchMode;
}

const SAFE_TOKEN_PATTERN = /^[A-Za-z0-9_.:-]{1,80}$/;

function sanitizeToken(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  if (!trimmed || !SAFE_TOKEN_PATTERN.test(trimmed)) return undefined;
  return trimmed;
}

export function extractSafeOAuthErrorCode(error: unknown): string | undefined {
  if (!error || typeof error !== 'object') return undefined;
  const record = error as { code?: unknown; name?: unknown };
  return sanitizeToken(record.code) ?? sanitizeToken(record.name);
}

function buildPayload(
  raw: Record<string, boolean | number | string | undefined>
): Record<string, boolean | number | string> {
  const output: Record<string, boolean | number | string> = {};
  for (const [key, value] of Object.entries(raw)) {
    if (value === undefined) continue;
    if (typeof value === 'string') {
      const safe = sanitizeToken(value);
      if (safe !== undefined) output[key] = safe;
      continue;
    }
    if (typeof value === 'number' && !Number.isFinite(value)) continue;
    output[key] = value;
  }
  return output;
}

function emitOAuthTelemetry(
  eventName: string,
  breadcrumbName: string,
  raw: Record<string, boolean | number | string | undefined>
): void {
  const payload = buildPayload(raw);
  try {
    recordCrashBreadcrumb(breadcrumbName, payload);
  } catch {
    // Telemetry must never interrupt sign-in.
  }
  try {
    trackEvent(eventName, payload);
  } catch {
    // Telemetry must never interrupt sign-in.
  }
}

export function trackOAuthAttempt(input: {
  entryPoint: OAuthEntryPoint;
  provider: OAuthProvider;
}): void {
  emitOAuthTelemetry('auth_oauth_attempt', 'auth_oauth:attempt', {
    entry_point: input.entryPoint,
    provider: input.provider,
  });
}

export function trackOAuthBrowserResult(input: {
  launch?: OAuthLaunchMetadata;
  provider: OAuthProvider;
  resultType: string;
}): void {
  emitOAuthTelemetry('auth_oauth_browser_result', 'auth_oauth:browser_result', {
    browser_package: input.launch?.browserPackage,
    candidate_count: input.launch?.candidateCount,
    launch_mode: input.launch?.launchMode,
    provider: input.provider,
    result_type: input.resultType,
  });
}

export function trackOAuthCancelled(input: {
  cancelStage: OAuthCancelStage;
  coldStart?: boolean;
  errorCode?: string;
  launch?: OAuthLaunchMetadata;
  provider: OAuthProvider;
  resultType?: string;
}): void {
  emitOAuthTelemetry('auth_oauth_cancelled', 'auth_oauth:cancelled', {
    browser_package: input.launch?.browserPackage,
    cancel_stage: input.cancelStage,
    cold_start: input.coldStart,
    error_code: input.errorCode,
    launch_mode: input.launch?.launchMode,
    provider: input.provider,
    result_type: input.resultType,
  });
}

export function trackOAuthFailed(input: {
  coldStart?: boolean;
  errorCode?: string;
  failureStage: OAuthFailureStage;
  launch?: OAuthLaunchMetadata;
  provider: OAuthProvider;
  resultType?: string;
}): void {
  emitOAuthTelemetry('auth_oauth_failed', 'auth_oauth:failed', {
    browser_package: input.launch?.browserPackage,
    cold_start: input.coldStart,
    error_code: input.errorCode,
    failure_stage: input.failureStage,
    launch_mode: input.launch?.launchMode,
    provider: input.provider,
    result_type: input.resultType,
  });
}

export function trackOAuthSucceeded(input: {
  coldStart?: boolean;
  launch?: OAuthLaunchMetadata;
  provider: OAuthProvider;
}): void {
  emitOAuthTelemetry('auth_oauth_succeeded', 'auth_oauth:succeeded', {
    browser_package: input.launch?.browserPackage,
    cold_start: input.coldStart,
    launch_mode: input.launch?.launchMode,
    provider: input.provider,
  });
}
