import type { OxygenExecutionFailureMetadata } from './action-execution-error';
import { OxygenProviderFailure } from './provider';
import { OxygenUntrustedHostedLinkError } from './untrusted-hosted-link-error';

export function classifyOxygenExecutionError(
  failure: unknown,
  uncertain: boolean,
  diagnostic: { operation?: string | null; httpStatus?: number | null }
): OxygenExecutionFailureMetadata {
  const outcome = uncertain ? 'indeterminate' : 'failed';
  const operation = diagnostic.operation ?? undefined;
  const httpStatus = diagnostic.httpStatus ?? undefined;

  if (failure instanceof OxygenProviderFailure) {
    return {
      outcome,
      errorKind: `provider_${failure.outcome}`,
      operation,
      httpStatus,
    };
  }

  if (failure instanceof OxygenUntrustedHostedLinkError) {
    return {
      outcome,
      errorKind: 'untrusted_hosted_link',
      operation,
      httpStatus,
    };
  }

  return {
    outcome,
    errorKind: 'unexpected_error',
    operation,
    httpStatus,
  };
}
