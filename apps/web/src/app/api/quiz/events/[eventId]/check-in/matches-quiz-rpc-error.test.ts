import { expect, it } from 'vitest';
import { matchesQuizRpcError } from './matches-quiz-rpc-error';

it('accepts only the exact code and message in an RPC error', () => {
  expect(
    matchesQuizRpcError(
      { code: 'QZ062', message: 'required' },
      'QZ062',
      'required'
    )
  ).toBe(true);
  expect(
    matchesQuizRpcError(
      { code: 'QZ062', message: 'different' },
      'QZ062',
      'required'
    )
  ).toBe(false);
  expect(
    matchesQuizRpcError(
      { code: '42501', message: 'required' },
      'QZ062',
      'required'
    )
  ).toBe(false);
  expect(matchesQuizRpcError({ code: 'QZ062' }, 'QZ062', 'required')).toBe(
    false
  );
  expect(matchesQuizRpcError(null, 'QZ062', 'required')).toBe(false);
});
