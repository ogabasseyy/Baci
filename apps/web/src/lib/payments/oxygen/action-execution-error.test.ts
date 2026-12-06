import { expect, it } from 'vitest';
import { OxygenActionExecutionError } from './action-execution-error';

it('stores safe execution failure metadata on the error instance', () => {
  const error = new OxygenActionExecutionError('Hosted link rejected', {
    outcome: 'failed',
    errorKind: 'untrusted_hosted_link',
    operation: 'selfie',
    httpStatus: 200,
  });

  expect(error).toBeInstanceOf(Error);
  expect(error.name).toBe('OxygenActionExecutionError');
  expect(error.metadata).toEqual({
    outcome: 'failed',
    errorKind: 'untrusted_hosted_link',
    operation: 'selfie',
    httpStatus: 200,
  });
});
