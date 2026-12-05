import { describe, expect, it } from 'vitest';
import { classifyOxygenExecutionError } from './classify-oxygen-execution-error';
import { OxygenProviderFailure } from './provider';
import { OxygenUntrustedHostedLinkError } from './untrusted-hosted-link-error';

describe('classifyOxygenExecutionError', () => {
  it('classifies untrusted hosted link, provider failures, and unexpected errors safely', () => {
    expect(
      classifyOxygenExecutionError(
        new OxygenUntrustedHostedLinkError(),
        false,
        { operation: 'selfie', httpStatus: 200 }
      )
    ).toEqual({
      outcome: 'failed',
      errorKind: 'untrusted_hosted_link',
      operation: 'selfie',
      httpStatus: 200,
    });

    expect(
      classifyOxygenExecutionError(
        new OxygenProviderFailure('rejected', undefined),
        false,
        {
          operation: 'selfie',
          httpStatus: 400,
          providerCode: 'SELFIE_NOT_READY',
          providerMessage: 'Customer Ada Buyer must complete BVN first',
          providerRequestId: 'req-123',
          durationMs: 420,
        }
      )
    ).toEqual({
      outcome: 'failed',
      errorKind: 'provider_rejected',
      operation: 'selfie',
      httpStatus: 400,
      providerCode: 'SELFIE_NOT_READY',
      providerMessage: 'Customer Ada Buyer must complete BVN first',
      providerRequestId: 'req-123',
      durationMs: 420,
    });

    expect(
      classifyOxygenExecutionError(
        new Error('sensitive internal detail'),
        true,
        {
          operation: null,
          httpStatus: null,
        }
      )
    ).toEqual({
      outcome: 'indeterminate',
      errorKind: 'unexpected_error',
      operation: undefined,
      httpStatus: undefined,
    });
  });

  it('redacts sensitive tokens and phone numbers from providerMessage', () => {
    const result = classifyOxygenExecutionError(
      new OxygenProviderFailure('rejected', undefined),
      false,
      {
        operation: 'selfie',
        httpStatus: 400,
        providerMessage: 'Failed for 2348001234567 with Bearer secret_tok_123',
      }
    );

    expect(result.providerMessage).not.toContain('2348001234567');
    expect(result.providerMessage).not.toContain('secret_tok_123');
  });
});
