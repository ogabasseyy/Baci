import { MAX_LOGGED_PROVIDER_MESSAGE_LENGTH } from '@/constants/oxygen-logging';
import type { OxygenExecutionFailureMetadata } from './action-execution-error';
import { OxygenProviderFailure } from './provider';
import { redactOxygenDiagnosticText } from './redact-diagnostic';
import { OxygenUntrustedHostedLinkError } from './untrusted-hosted-link-error';

const MAX_LOGGED_PROVIDER_ID_LENGTH = 64;

function sanitizeLoggedText(
  value: string | null | undefined,
  maxLength: number,
  redactNumbers = true
): string | undefined {
  if (!value) return undefined;
  return redactOxygenDiagnosticText(value, undefined, [], redactNumbers).slice(
    0,
    maxLength
  );
}

/**
 * Classifies an execution failure into safe, bounded metadata.
 * Callers must pass diagnostics already scrubbed by `readOxygenFailureDiagnostic`.
 */
export function classifyOxygenExecutionError(
  failure: unknown,
  uncertain: boolean,
  diagnostic: {
    operation?: string | null;
    httpStatus?: number | null;
    providerCode?: string | null;
    providerMessage?: string | null;
    providerRequestId?: string | null;
    durationMs?: number | null;
  }
): OxygenExecutionFailureMetadata {
  const outcome = uncertain ? 'indeterminate' : 'failed';
  const operation = diagnostic.operation ?? undefined;
  const httpStatus = diagnostic.httpStatus ?? undefined;
  const providerCode = sanitizeLoggedText(
    diagnostic.providerCode,
    MAX_LOGGED_PROVIDER_ID_LENGTH,
    false
  );
  const providerMessage = sanitizeLoggedText(
    diagnostic.providerMessage,
    MAX_LOGGED_PROVIDER_MESSAGE_LENGTH
  );
  const providerRequestId = sanitizeLoggedText(
    diagnostic.providerRequestId,
    MAX_LOGGED_PROVIDER_ID_LENGTH,
    false
  );
  const durationMs =
    typeof diagnostic.durationMs === 'number' &&
    Number.isFinite(diagnostic.durationMs)
      ? Math.max(0, Math.round(diagnostic.durationMs))
      : undefined;

  if (failure instanceof OxygenProviderFailure) {
    return {
      outcome,
      errorKind: `provider_${failure.outcome}`,
      operation,
      httpStatus,
      providerCode,
      providerMessage,
      providerRequestId,
      durationMs,
    };
  }

  if (failure instanceof OxygenUntrustedHostedLinkError) {
    return {
      outcome,
      errorKind: 'untrusted_hosted_link',
      operation,
      httpStatus,
      providerCode,
      providerMessage,
      providerRequestId,
      durationMs,
    };
  }

  return {
    outcome,
    errorKind: 'unexpected_error',
    operation,
    httpStatus,
    providerCode,
    providerMessage,
    providerRequestId,
    durationMs,
  };
}
