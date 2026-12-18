import { expect, it } from 'vitest';
import {
  OxygenExistingBvnPreflightError,
  oxygenExistingBvnCode,
  oxygenExistingBvnMessage,
} from './existing-bvn';

it('reports an existing-BVN selfie block with safe non-PII copy', () => {
  const error = new OxygenExistingBvnPreflightError();

  expect(error.code).toBe(oxygenExistingBvnCode);
  expect(error.dispatchState).toBe('not_dispatched');
  expect(error.message).toBe(oxygenExistingBvnMessage);
  expect(error.message.toLowerCase()).toContain('another payment method');
  expect(error.message.toLowerCase()).toContain('support');
  expect(error.message).not.toMatch(/BVN already exists/i);
});
