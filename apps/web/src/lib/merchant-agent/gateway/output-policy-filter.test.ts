import { describe, expect, it } from 'vitest';
import { applyOutputExposurePolicy } from './output-policy-filter';

describe('applyOutputExposurePolicy', () => {
  const sampleOrder = {
    orderId: 'ord-1',
    total: 50_000,
    customerEmail: 'ada@example.com',
    email_address: 'alt@example.com',
    support_email: 'help@store.test',
    phone_number: '+2348012345678',
    customer_name: 'Ada Obi',
    bank_account_number: '0123456789',
    shippingAddress: { street: '12 Allen Ave', city: 'Lagos' },
    items: [
      { sku: 'IP16', qty: 1 },
      { sku: 'CASE', qty: 2 },
    ],
  };

  it('returns data untouched for full exposure policy', () => {
    expect(applyOutputExposurePolicy(sampleOrder, 'full')).toBe(sampleOrder);
  });

  it('redacts common PII key variants recursively for redacted_pii policy', () => {
    const redacted = applyOutputExposurePolicy(sampleOrder, 'redacted_pii');
    expect(redacted.customerEmail).toBe('[REDACTED]');
    expect(redacted.email_address).toBe('[REDACTED]');
    expect(redacted.support_email).toBe('[REDACTED]');
    expect(redacted.phone_number).toBe('[REDACTED]');
    expect(redacted.customer_name).toBe('[REDACTED]');
    expect(redacted.bank_account_number).toBe('[REDACTED]');
    expect(redacted.shippingAddress).toBe('[REDACTED]');
    expect(redacted.orderId).toBe('ord-1');
    expect(redacted.items).toEqual(sampleOrder.items);
  });

  it('redacts PII and summarizes nested detail arrays for summary_only policy', () => {
    const summary = applyOutputExposurePolicy(
      sampleOrder,
      'summary_only'
    ) as unknown as Record<string, unknown>;
    expect(summary.customerEmail).toBe('[REDACTED]');
    expect(summary.customer_name).toBe('[REDACTED]');
    expect(summary.items).toEqual({ count: 2 });
    expect(summary.total).toBe(50_000);
  });

  it('fails closed beyond depth 8 instead of passing through deeply nested PII', () => {
    let deep: Record<string, unknown> = { email_address: 'deep@example.com' };
    for (let i = 0; i < 10; i += 1) {
      deep = { nested: deep };
    }
    const result = JSON.stringify(
      applyOutputExposurePolicy(deep, 'redacted_pii')
    );
    expect(result).not.toContain('deep@example.com');
    expect(result).toContain('[REDACTED_DEPTH_LIMIT]');
  });
});
