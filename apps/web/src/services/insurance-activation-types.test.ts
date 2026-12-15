import { describe, expect, it } from 'vitest';
import { InsuranceActivationError } from './insurance-activation-types';

describe('InsuranceActivationError', () => {
  it('sets default status and error code while preserving Error identity', () => {
    const error = new InsuranceActivationError('Activation failed');

    expect(error).toBeInstanceOf(Error);
    expect(error).toBeInstanceOf(InsuranceActivationError);
    expect(error.name).toBe('InsuranceActivationError');
    expect(error.message).toBe('Activation failed');
    expect(error.status).toBe(400);
    expect(error.code).toBe('ACTIVATION_ERROR');
  });

  it('preserves explicit HTTP status and error code overrides', () => {
    const minValueError = new InsuranceActivationError(
      'Item below minimum value',
      422,
      'MIN_VALUE_NOT_MET'
    );
    expect(minValueError.status).toBe(422);
    expect(minValueError.code).toBe('MIN_VALUE_NOT_MET');

    const conflictError = new InsuranceActivationError(
      'Activation already in progress',
      409,
      'ALREADY_IN_PROGRESS'
    );
    expect(conflictError.status).toBe(409);
    expect(conflictError.code).toBe('ALREADY_IN_PROGRESS');
  });
});
