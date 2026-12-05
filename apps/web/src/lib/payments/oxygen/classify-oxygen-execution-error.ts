import type { OxygenExecutionFailureMetadata } from './action-execution-error';
import { OxygenProviderFailure } from './provider';
import { sanitizeLoggedProviderFields } from './sanitize-logged-provider-fields';
import { OxygenUntrustedHostedLinkError } from './untrusted-hosted-link-error';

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
  const providerFields = sanitizeLoggedProviderFields(diagnostic);

  if (failure instanceof OxygenProviderFailure) {
    return {
      outcome,
      errorKind: `provider_${failure.outcome}`,
      operation,
      httpStatus,
      ...providerFields,
    };
  }

  if (failure instanceof OxygenUntrustedHostedLinkError) {
    return {
      outcome,
      errorKind: 'untrusted_hosted_link',
      operation,
      httpStatus,
      ...providerFields,
    };
  }

  return {
    outcome,
    errorKind: 'unexpected_error',
    operation,
    httpStatus,
    ...providerFields,
  };
}
