import { MAX_LOGGED_PROVIDER_MESSAGE_LENGTH } from '@/constants/oxygen-logging';
import type { OxygenRuntimeAction } from '@/schemas/oxygen-runtime';
import { OxygenActionExecutionError } from './action-execution-error';
import { OxygenActionPreflightError } from './action-preflight-error';
import { OxygenActiveLoanPreflightError } from './booking-rejection';
import {
  OxygenPaymentOriginUnverifiedError,
  oxygenPaymentOriginCode,
} from './payment-origin-error';
import { OxygenProviderFailure } from './provider';
import { redactOxygenDiagnosticText } from './redact-diagnostic';

function optionalProviderFields(meta: {
  providerCode?: string | null;
  providerMessage?: string | null;
  providerRequestId?: string | null;
  durationMs?: number | null;
}) {
  return {
    ...(meta.providerCode ? { providerCode: meta.providerCode } : {}),
    ...(meta.providerMessage
      ? {
          providerMessage: redactOxygenDiagnosticText(
            meta.providerMessage,
            undefined
          ).slice(0, MAX_LOGGED_PROVIDER_MESSAGE_LENGTH),
        }
      : {}),
    ...(meta.providerRequestId
      ? { providerRequestId: meta.providerRequestId }
      : {}),
    ...(meta.durationMs !== undefined && meta.durationMs !== null
      ? { durationMs: meta.durationMs }
      : {}),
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
      ...optionalProviderFields(failure.metadata),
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
      ...(failure.diagnostic ? optionalProviderFields(failure.diagnostic) : {}),
    });
    return;
  }

  console.error('oxygen_workflow_action_failed', {
    action,
    workflowId,
    errorKind: 'unexpected_error',
    errorName: failure instanceof Error ? failure.name : typeof failure,
  });
}
