import { oxygenProviderRejectionCode } from '@baci/shared/oxygen';
import { expect, it, vi } from 'vitest';
import { OxygenActionExecutionError } from '@/lib/payments/oxygen/action-execution-error';
import { oxygenInvalidStatementResponseMessage } from '@/lib/payments/oxygen/invalid-statement-response';
import { OxygenProviderFailure } from '@/lib/payments/oxygen/provider';
import { mapOxygenActionFailureResponse } from './action-failure-response';

vi.mock('@/lib/payments/oxygen/action-error-logging', () => ({
  logOxygenActionFailure: vi.fn(),
}));
const headers = { 'Cache-Control': 'no-store' };
it('maps Oxygen invalid statement response rejections to actionable customer guidance within OXYGEN_PROVIDER_REJECTION', async () => {
  const wrapped = mapOxygenActionFailureResponse({
    action: 'refresh_eligibility',
    workflowId: 'wf-1',
    failure: new OxygenActionExecutionError('Eligibility rejected', {
      outcome: 'failed',
      errorKind: 'provider_rejected',
      operation: 'eligibility',
      httpStatus: 400,
      providerMessage: 'Invalid statement response received',
    }),
    headers,
  });
  expect(wrapped.status).toBe(409);
  expect(await wrapped.json()).toEqual({
    code: oxygenProviderRejectionCode,
    error: oxygenInvalidStatementResponseMessage,
    providerMessage: oxygenInvalidStatementResponseMessage,
  });

  const direct = mapOxygenActionFailureResponse({
    action: 'refresh_eligibility',
    workflowId: 'wf-1',
    failure: new OxygenProviderFailure('rejected', undefined, {
      operation: 'eligibility',
      kind: 'http',
      outcome: 'rejected',
      httpStatus: 400,
      providerCode: null,
      providerMessage: 'Invalid statement response received',
      providerRequestId: null,
      capture: 'parsed',
      occurredAt: '2026-12-14T15:55:48Z',
      durationMs: 28120,
    }),
    headers,
  });
  expect(direct.status).toBe(409);
  expect(await direct.json()).toEqual({
    code: oxygenProviderRejectionCode,
    error: oxygenInvalidStatementResponseMessage,
    providerMessage: oxygenInvalidStatementResponseMessage,
  });

  const otherAction = mapOxygenActionFailureResponse({
    action: 'book',
    workflowId: 'wf-1',
    failure: new OxygenActionExecutionError('Book rejected', {
      outcome: 'failed',
      errorKind: 'provider_rejected',
      operation: 'book',
      httpStatus: 400,
      providerMessage: 'Invalid statement response received',
    }),
    headers,
  });
  expect(await otherAction.json()).toEqual({
    code: oxygenProviderRejectionCode,
    error: 'Invalid statement response received',
    providerMessage: 'Invalid statement response received',
  });
});
it('exposes only a static timeout signal after eligibility retries', async () => {
  const response = mapOxygenActionFailureResponse({
    action: 'refresh_eligibility',
    workflowId: 'wf',
    headers,
    failure: new OxygenActionExecutionError('private', {
      errorKind: 'provider_indeterminate',
      operation: 'eligibility',
      outcome: 'failed',
      providerCode: 'timeout',
      providerMessage: 'private',
    }),
  });
  expect(response.status).toBe(409);
  expect(await response.json()).toEqual({
    code: 'OXYGEN_ELIGIBILITY_TIMEOUT',
    error: 'Oxygen is still checking your bank details. Check for an update.',
  });
});
