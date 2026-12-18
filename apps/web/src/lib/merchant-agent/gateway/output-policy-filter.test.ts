import { describe, expect, it } from 'vitest';
import { applyOutputExposurePolicy } from './output-policy-filter';

describe('applyOutputExposurePolicy', () => {
  const sampleOrder = {
    orderId: 'ord-1',
    name: 'Ada Obi',
    shippingStatus: 'shipped',
    shippingProvider: 'GIGL',
    total: 50_000,
    customerEmail: 'ada@example.com',
    email_address: 'alt@example.com',
    support_email: 'help@store.test',
    phone_number: '+2348012345678',
    customer_name: 'Ada Obi',
    bank_account_number: '0123456789',
    creditCardNumber: '4111-1111-1111-1111',
    passportNumber: 'A12345678',
    dateOfBirth: '1992-04-15',
    nationalId: '99887766554',
    taxIdentificationNumber: 'TIN-12345678',
    driversLicenseNumber: 'DL-998877',
    governmentId: 'GOV-445566',
    deliveryNote:
      'Call +234 809 555 1234 or 08012345678 or email ada.obi@store.ng on arrival.',
    internalComment:
      'Call +234 809 555 1234 or 08012345678 or email ada.obi@store.ng on arrival.',
    shippingAddress: { street: '12 Allen Ave', city: 'Lagos' },
    delivery: {
      line1: '12 Allen Ave',
      city: 'Lagos',
      town: 'Ikeja',
      apartment: 'Flat 3B',
      landmark: 'Opposite Ada Obi house',
      status: 'pending',
    },
    addr: '12 Allen Ave, Ikeja',
    mailingAddr: 'PO Box 42, Lagos',
    givenName: 'Ada',
    familyName: 'Obi',
    legalName: 'Adaeze Obi',
    birthDate: '1992-04-15',
    acctNumber: '0123456789',
    mail: 'ada.short@example.com',
    productName: 'iPhone 16 Pro',
    openingHours: '09:00-18:00',
    trainingStatus: 'complete',
    orderNumber: 'ORD-20261208-001',
    createdAt: '2026-12-08T05:38:33Z',
    occurredAt: new Date('2026-12-08T05:38:33.000Z'),
    userNin: '99887766554',
    recipientName: 'Chidi Eze',
    buyerName: 'Tunde Balogun',
    msisdn: '+2348023456789',
    customer: { name: 'Ada Obi', tel: '08012345678', id: 'cust-1' },
    nestedCustomer: [['Example Person']],
    buyer: 'Tunde Balogun',
    recipient: 'Chidi Eze',
    payers: ['Ada Obi', 'Tunde Balogun'],
    contact: { value: 'Ada Private', label: 'VIP' },
    items: [
      { sku: 'IP16', qty: 1 },
      { sku: 'CASE', qty: 2 },
    ],
    orders: [
      { id: 'ord-1', total: 50_000 },
      { id: 'ord-2', total: 25_000 },
      { id: 'ord-3', total: 10_000 },
    ],
  };

  it('returns data untouched for full exposure policy', () => {
    expect(applyOutputExposurePolicy(sampleOrder, 'full')).toBe(sampleOrder);
  });

  it('redacts sensitive keys and scrubs free-text PII patterns for redacted_pii policy', () => {
    const redacted = applyOutputExposurePolicy(sampleOrder, 'redacted_pii');
    expect(redacted.customerEmail).toBe('[REDACTED]');
    expect(redacted.email_address).toBe('[REDACTED]');
    expect(redacted.support_email).toBe('[REDACTED]');
    expect(redacted.phone_number).toBe('[REDACTED]');
    expect(redacted.customer_name).toBe('[REDACTED]');
    expect(redacted.bank_account_number).toBe('[REDACTED]');
    expect(redacted.creditCardNumber).toBe('[REDACTED]');
    expect(redacted.passportNumber).toBe('[REDACTED]');
    expect(redacted.dateOfBirth).toBe('[REDACTED]');
    expect(redacted.nationalId).toBe('[REDACTED]');
    expect(redacted.taxIdentificationNumber).toBe('[REDACTED]');
    expect(redacted.driversLicenseNumber).toBe('[REDACTED]');
    expect(redacted.governmentId).toBe('[REDACTED]');
    expect(redacted.shippingAddress).toBe('[REDACTED]');
    expect(redacted.delivery).toEqual({
      line1: '[REDACTED]',
      city: '[REDACTED]',
      town: '[REDACTED]',
      apartment: '[REDACTED]',
      landmark: '[REDACTED]',
      status: 'pending',
    });
    expect(redacted.addr).toBe('[REDACTED]');
    expect(redacted.mailingAddr).toBe('[REDACTED]');
    expect(redacted.givenName).toBe('[REDACTED]');
    expect(redacted.familyName).toBe('[REDACTED]');
    expect(redacted.legalName).toBe('[REDACTED]');
    expect(redacted.birthDate).toBe('[REDACTED]');
    expect(redacted.acctNumber).toBe('[REDACTED]');
    expect(redacted.mail).toBe('[REDACTED]');
    expect(redacted.productName).toBe('iPhone 16 Pro');
    expect(redacted.openingHours).toBe('09:00-18:00');
    expect(redacted.trainingStatus).toBe('complete');
    expect(redacted.orderNumber).toBe('ORD-20261208-001');
    expect(redacted.createdAt).toBe('2026-12-08T05:38:33Z');
    expect(redacted.occurredAt).toBe('2026-12-08T05:38:33.000Z');
    expect(redacted.userNin).toBe('[REDACTED]');
    expect(redacted.recipientName).toBe('[REDACTED]');
    expect(redacted.buyerName).toBe('[REDACTED]');
    expect(redacted.msisdn).toBe('[REDACTED]');
    expect(redacted.customer).toEqual({
      name: '[REDACTED]',
      tel: '[REDACTED]',
      id: 'cust-1',
    });
    expect(redacted.buyer).toBe('[REDACTED]');
    expect(redacted.recipient).toBe('[REDACTED]');
    expect(redacted.payers).toEqual(['[REDACTED]', '[REDACTED]']);
    expect(redacted.contact).toEqual({
      value: '[REDACTED]',
      label: '[REDACTED]',
    });
    expect(redacted.deliveryNote).toBe('[REDACTED]');
    expect(redacted.internalComment).not.toContain('ada.obi@store.ng');
    expect(redacted.internalComment).not.toContain('809 555 1234');
    expect(redacted.internalComment).not.toContain('08012345678');
    expect(redacted.internalComment).toContain('[REDACTED_EMAIL]');
    expect(redacted.internalComment).toContain('[REDACTED_PHONE]');
    expect(redacted.name).toBe('[REDACTED]');
    expect(redacted.shippingStatus).toBe('shipped');
    expect(redacted.shippingProvider).toBe('GIGL');
    expect(redacted.nestedCustomer).toEqual([['[REDACTED]']]);
    expect(redacted.orderId).toBe('ord-1');
  });

  it('redacts PII and summarizes nested detail arrays and objects for summary_only policy', () => {
    const summary = applyOutputExposurePolicy(
      { ...sampleOrder, orderDetail: { lineTotal: 50_000, status: 'paid' } },
      'summary_only'
    ) as unknown as Record<string, unknown>;
    expect(summary.customerEmail).toBe('[REDACTED]');
    expect(summary.creditCardNumber).toBe('[REDACTED]');
    expect(summary.items).toEqual({ count: 2 });
    expect(summary.orders).toEqual({ count: 3 });
    expect(summary.orderDetail).toEqual({ summarized: true, keys: 2 });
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
