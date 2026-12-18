import { describe, expect, it } from 'vitest';
import { orderSchema } from './partner-order-submission';

const input = {
  quote_id: '20000000-0000-4000-8000-000000000001',
  partner_order_id: 'example-order',
  recipient: {
    name: ' Example Buyer ',
    phone: '+2348000000000',
    email: 'buyer@example.invalid',
  },
  payment: {
    source: 'example_provider',
    reference: 'charge-reference',
    amount_minor: 171200,
    currency: 'NGN',
  },
};

describe('partner order submission schema', () => {
  it('parses quoted NGN payment and trims contact text', () => {
    expect(orderSchema.parse(input).recipient.name).toBe('Example Buyer');
  });

  it.each([
    { ...input, quote_id: 'missing' },
    { ...input, partner_order_id: 'x'.repeat(129) },
    { ...input, recipient: { ...input.recipient, phone: '08000000000' } },
    { ...input, recipient: { ...input.recipient, email: undefined } },
    { ...input, payment: { ...input.payment, amount_minor: 1.25 } },
    { ...input, payment: { ...input.payment, currency: 'USD' } },
    { ...input, merchant_id: 'another-store' },
  ])('rejects input outside the order contract', (invalid) => {
    expect(orderSchema.safeParse(invalid).success).toBe(false);
  });
});

const creditInput = {
  quote_id: input.quote_id,
  partner_order_id: input.partner_order_id,
  recipient: input.recipient,
  settlement_method: 'ship_on_credit',
  square_payment_reference: 'square-capture_123',
};

describe('Ship on Credit order submission', () => {
  it('reports an unsupported settlement method at the discriminator field', () => {
    const result = orderSchema.safeParse({
      ...creditInput,
      settlement_method: 'unsupported',
    });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues[0]?.path).toEqual(['settlement_method']);
    }
  });
  it.each([
    'a',
    'Z'.repeat(128),
    'square-capture_123',
  ])('accepts a Square reference within the length limits', (reference) => {
    expect(
      orderSchema.parse({ ...creditInput, square_payment_reference: reference })
    ).toMatchObject({
      settlement_method: 'ship_on_credit',
      square_payment_reference: reference,
    });
  });

  it('trims the reference before validating its length and characters', () => {
    const reference = 'Z'.repeat(128);
    expect(
      orderSchema.parse({
        ...creditInput,
        square_payment_reference: ` ${reference} `,
      })
    ).toMatchObject({
      square_payment_reference: reference,
    });
  });

  it.each([
    undefined,
    null,
    123,
    '',
    '  ',
    'a'.repeat(129),
    'square.capture',
    'square capture',
  ])('rejects an invalid Square reference (%s)', (reference) => {
    expect(
      orderSchema.safeParse({
        ...creditInput,
        square_payment_reference: reference,
      }).success
    ).toBe(false);
  });

  it.each([
    undefined,
    null,
    'prepaid',
    'SHIP_ON_CREDIT',
    ' ship_on_credit ',
  ])('requires the exact settlement method (%s)', (method) => {
    expect(
      orderSchema.safeParse({ ...creditInput, settlement_method: method })
        .success
    ).toBe(false);
  });

  it.each([
    { ...creditInput, payment: input.payment },
    { ...creditInput, merchant_id: 'another-store' },
    { ...creditInput, quote_id: 'invalid' },
    { ...creditInput, partner_order_id: 'x'.repeat(129) },
    { ...creditInput, partner_order_id: 'reference\u0000' },
    { ...creditInput, partner_order_id: 'reference\nsecond-line' },
    { ...creditInput, partner_order_id: '<reference>' },
    { ...creditInput, recipient: { ...input.recipient, email: undefined } },
  ])('rejects conflicting or invalid handoff data', (payload) => {
    expect(orderSchema.safeParse(payload).success).toBe(false);
  });
});
