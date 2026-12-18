import { MAX_LOGGED_PROVIDER_MESSAGE_LENGTH } from '@/constants/oxygen-logging';
import { redactOxygenDiagnosticText } from './redact-diagnostic';

const MAX_LOGGED_PROVIDER_ID_LENGTH = 64;
const SAFE_CORRELATION_ID_PATTERN = /^[a-zA-Z0-9._:-]{1,64}$/;

export interface SanitizedProviderLogFields {
  providerCode?: string;
  providerMessage?: string;
  providerRequestId?: string;
  durationMs?: number;
}

function sanitizeAllowlistedId(
  value: string | null | undefined
): string | undefined {
  if (!value) return undefined;
  const trimmed = value.trim();
  if (
    trimmed.length === 0 ||
    trimmed.length > MAX_LOGGED_PROVIDER_ID_LENGTH ||
    !SAFE_CORRELATION_ID_PATTERN.test(trimmed)
  )
    return undefined;
  return trimmed;
}

/**
 * Normalizes pre-redacted provider diagnostic fields for structured logging.
 * Preserves allowlisted correlation IDs (including UUIDs) without running them
 * through the prose UUID redactor, while scrubbing/bounding provider messages.
 */
export function sanitizeLoggedProviderFields(meta: {
  providerCode?: string | null;
  providerMessage?: string | null;
  providerRequestId?: string | null;
  durationMs?: number | null;
}): SanitizedProviderLogFields {
  const providerCode = sanitizeAllowlistedId(meta.providerCode);
  const providerMessage = meta.providerMessage
    ? redactOxygenDiagnosticText(meta.providerMessage, undefined).slice(
        0,
        MAX_LOGGED_PROVIDER_MESSAGE_LENGTH
      )
    : undefined;
  const providerRequestId = sanitizeAllowlistedId(meta.providerRequestId);
  const durationMs =
    typeof meta.durationMs === 'number' && Number.isFinite(meta.durationMs)
      ? Math.max(0, Math.round(meta.durationMs))
      : undefined;

  return {
    ...(providerCode ? { providerCode } : {}),
    ...(providerMessage ? { providerMessage } : {}),
    ...(providerRequestId ? { providerRequestId } : {}),
    ...(durationMs !== undefined ? { durationMs } : {}),
  };
}
