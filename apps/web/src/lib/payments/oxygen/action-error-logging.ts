import type { OxygenRuntimeAction } from '@/schemas/oxygen-runtime';
import { OxygenActionPreflightError } from './action-preflight-error';
import { OxygenActiveLoanPreflightError } from './booking-rejection';
import {
  OxygenPaymentOriginUnverifiedError,
  oxygenPaymentOriginCode,
} from './payment-origin-error';
import { OxygenProviderFailure } from './provider';

export type OxygenExecutionErrorKind =
  | 'untrusted_hosted_link'
  | 'provider_rejected'
  | 'provider_indeterminate'
  | 'provider_not_sent'
  | 'runtime_failed';

export interface OxygenExecutionFailureMetadata {
  outcome: 'failed' | 'indeterminate';
  errorKind: OxygenExecutionErrorKind;
  operation?: string;
  httpStatus?: number;
}

/**
 * Preserves safe non-PII diagnostic metadata across the runtime boundary
 * without leaking provider payloads, tokens, or raw database errors.
 */
export class OxygenActionExecutionError extends Error {
  constructor(
    message: string,
    public readonly metadata: OxygenExecutionFailureMetadata
  ) {
    super(message);
    this.name = 'OxygenActionExecutionError';
  }
}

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
  if (
    failure instanceof Error &&
    failure.message.toLowerCase().includes('untrusted hosted link')
  ) {
    return {
      outcome,
      errorKind: 'untrusted_hosted_link',
      operation,
      httpStatus,
    };
  }
  return {
    outcome,
    errorKind: 'runtime_failed',
    operation,
    httpStatus,
  };
}

export function logOxygenActionFailure(
  action: OxygenRuntimeAction['action'],
  workflowId: string,
  failure: unknown
): void {
  if (
    failure instanceof OxygenActiveLoanPreflightError ||
    failure instanceof OxygenActionPreflightError
  ) {
    console.error('oxygen_workflow_action_preflight_rejected', {
      action,
      workflowId,
      code: failure.code,
    });
    return;
  }

  if (failure instanceof OxygenPaymentOriginUnverifiedError) {
    console.error('oxygen_workflow_action_failed', {
      action,
      workflowId,
      errorKind: 'payment_origin_unverified',
      code: oxygenPaymentOriginCode,
    });
    return;
  }

  if (failure instanceof OxygenActionExecutionError) {
    console.error('oxygen_workflow_action_failed', {
      action,
      workflowId,
      errorKind: failure.metadata.errorKind,
      outcome: failure.metadata.outcome,
      ...(failure.metadata.operation
        ? { operation: failure.metadata.operation }
        : {}),
      ...(failure.metadata.httpStatus !== undefined
        ? { httpStatus: failure.metadata.httpStatus }
        : {}),
    });
    return;
  }

  if (failure instanceof OxygenProviderFailure) {
    console.error('oxygen_workflow_action_failed', {
      action,
      workflowId,
      errorKind: `provider_${failure.outcome}`,
      ...(failure.diagnostic?.operation
        ? { operation: failure.diagnostic.operation }
        : {}),
      ...(failure.diagnostic?.httpStatus !== undefined
        ? { httpStatus: failure.diagnostic.httpStatus }
        : {}),
      ...(failure.code ? { code: failure.code } : {}),
    });
    return;
  }

  console.error('oxygen_workflow_action_failed', {
    action,
    workflowId,
    errorKind: 'unexpected_error',
  });
}
