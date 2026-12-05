import { MAX_LOGGED_PROVIDER_MESSAGE_LENGTH } from '@/constants/oxygen-logging';
import type { OxygenExecutionFailureMetadata } from './action-execution-error';
import { OxygenProviderFailure } from './provider';
import { redactOxygenDiagnosticText } from './redact-diagnostic';
import { OxygenUntrustedHostedLinkError } from './untrusted-hosted-link-error';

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
  const providerCode = diagnostic.providerCode ?? undefined;
  const providerMessage = diagnostic.providerMessage
    ? redactOxygenDiagnosticText(diagnostic.providerMessage, undefined).slice(
        0,
        MAX_LOGGED_PROVIDER_MESSAGE_LENGTH
      )
    : undefined;
  const providerRequestId = diagnostic.providerRequestId ?? undefined;
  const durationMs = diagnostic.durationMs ?? undefined;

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
