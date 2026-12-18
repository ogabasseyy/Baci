import { PROFORMA_INVOICE_DUE_DAY_OPTIONS } from '@baci/shared';
import { describe, expect, it } from 'vitest';
import { invoiceDueDaysSchema } from './invoice-due-days';

describe('invoiceDueDaysSchema', () => {
  it.each(
    PROFORMA_INVOICE_DUE_DAY_OPTIONS
  )('accepts supported preset %i days', (days) => {
    const parsed = invoiceDueDaysSchema.safeParse(days);
    expect(parsed).toEqual({ success: true, data: days });
  });

  it('accepts omitted (undefined) values so callers can fall back to the default', () => {
    expect(invoiceDueDaysSchema.safeParse(undefined)).toEqual({
      success: true,
      data: undefined,
    });
  });

  it.each([
    0,
    -1,
    2,
    4,
    6,
    8,
    13,
    15,
    30,
    3.5,
    Number.NaN,
    Number.POSITIVE_INFINITY,
    '7',
    '14',
    null,
    true,
    false,
    {},
    [],
  ])('rejects unsupported or out-of-range value: %p', (invalidValue) => {
    const parsed = invoiceDueDaysSchema.safeParse(invalidValue);
    expect(parsed.success).toBe(false);
  });
});
