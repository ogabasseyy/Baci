import { describe, expect, it } from 'vitest';
import { applyOutputExposurePolicy } from './output-policy-filter';

describe('applyOutputExposurePolicy', () => {
  const sampleOrder = {
    orderId: 'ord-1',
    total: 50_000,
    customerEmail: 'ada@example.com',
    customer_phone: '+2348012345678',
    shippingAddress: { street: '12 Allen Ave', city: 'Lagos' },
    items: [
      { sku: 'IP16', qty: 1 },
      { sku: 'CASE', qty: 2 },
    ],
  };

  it('returns data untouched for full exposure policy', () => {
    expect(applyOutputExposurePolicy(sampleOrder, 'full')).toBe(sampleOrder);
  });

  it('redacts customer PII recursively for redacted_pii policy while preserving order items', () => {
    const redacted = applyOutputExposurePolicy(sampleOrder, 'redacted_pii');
    expect(redacted.customerEmail).toBe('[REDACTED]');
    expect(redacted.customer_phone).toBe('[REDACTED]');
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
    expect(summary.items).toEqual({ count: 2 });
    expect(summary.total).toBe(50_000);
  });
});
