import { describe, expect, it } from 'vitest';
import { sanitizeOxygenCustomerExplanation } from './customer-explanation';

describe('sanitizeOxygenCustomerExplanation', () => {
  it('preserves short readable policy numbers while redacting PII, secrets, and long IDs', () => {
    expect(
      sanitizeOxygenCustomerExplanation(
        'Bank statement must cover at least 3 months (90 days).'
      )
    ).toBe('Bank statement must cover at least 3 months (90 days).');

    const redacted = sanitizeOxygenCustomerExplanation(
      'Invalid BVN 12345678901 for Ada Buyer ada@example.test 08012345678 https://verify.test/t Bearer tok123 Authorization: Basic dXNlcjpwYXNz',
      { orderPhone: '08012345678', address: 'Ada Buyer Street' },
      ['tok123']
    );
    expect(redacted).toContain('Invalid BVN [redacted]');
    expect(redacted).not.toMatch(
      /12345678901|Ada|ada@|08012345678|verify\.test|tok123|Basic|dXNlcjpwYXNz/
    );
  });

  it('drops boilerplate, empty, and redaction-only noise while bounding length without splitting surrogate pairs', () => {
    expect(sanitizeOxygenCustomerExplanation('')).toBeUndefined();
    expect(sanitizeOxygenCustomerExplanation('Bad Request')).toBeUndefined();
    expect(
      sanitizeOxygenCustomerExplanation('Internal Server Error.')
    ).toBeUndefined();
    expect(
      sanitizeOxygenCustomerExplanation('ada@example.test 08012345678')
    ).toBeUndefined();

    const long = `Account balance history is insufficient: ${'detail '.repeat(60)}`;
    const bounded = sanitizeOxygenCustomerExplanation(long);
    expect(bounded).toBeDefined();
    expect(bounded?.length).toBeLessThanOrEqual(300);
    expect(bounded?.endsWith('…')).toBe(true);

    const prefix298 = `${'detail '.repeat(42)}abcd`;
    const withAstralAtBoundary = `${prefix298}😀tail`;
    const surrogateSafe =
      sanitizeOxygenCustomerExplanation(withAstralAtBoundary);
    expect(surrogateSafe).toBe(`${prefix298}…`);
    expect(/[\uD800-\uDBFF]$/.test(surrogateSafe?.slice(0, -1) ?? '')).toBe(
      false
    );
  });
});
