import { describe, expect, it } from 'vitest';
import { expectPartnerResponse } from './partner-openapi.test-support';

const installments = 'POST /orders/{orderId}/installments';
const request_id = '00000000-0000-4000-8000-000000000001';

describe('published partner response contract', () => {
  it('accepts early proxy rejections without a route request ID', () => {
    for (const operation of [
      'GET /catalog',
      'POST /orders',
      'POST /quotes',
      installments,
      'GET /order-submissions',
      'GET /orders/{orderId}',
    ] as const) {
      expectPartnerResponse(operation, 429, {
        error: 'Too many requests',
        message: 'Rate limit exceeded. Please try again later.',
        retryAfter: 0,
      });
      if (operation.startsWith('POST')) {
        expectPartnerResponse(operation, 415, {
          error: 'Unsupported Content-Type',
        });
        expectPartnerResponse(operation, 403, {
          error: 'Invalid Origin header',
        });
        expectPartnerResponse(operation, 413, {
          error: 'Payload too large',
          maxSize: '2MB',
        });
        expectPartnerResponse(operation, 413, {
          error: { code: 'PAYLOAD_TOO_LARGE' },
          request_id,
        });
      }
    }
  });

  it('requires transfer details only for active installments', () => {
    const active = { status: 'active', amount_minor: 10000, request_id };
    const account = {
      account_name: 'Example',
      bank_name: 'Bank',
      account_number: '0000000000',
      expires_at: '2026-12-14T00:00:00Z',
    };
    expectPartnerResponse(installments, 200, { ...active, account });
    expect(() => expectPartnerResponse(installments, 200, active)).toThrow();
    const paid = { ...active, status: 'paid' };
    expectPartnerResponse(installments, 200, paid);
    expect(() =>
      expectPartnerResponse(installments, 200, { ...paid, internal: true })
    ).toThrow();
    expect(() =>
      expectPartnerResponse(installments, 200, { ...paid, account })
    ).toThrow();
  });

  it('describes unavailable and expired installment responses', () => {
    for (const status of [403, 503]) {
      expectPartnerResponse(installments, status, {
        error: { code: 'INSTALLMENTS_UNAVAILABLE' },
        request_id,
      });
    }
    expectPartnerResponse(installments, 409, {
      error: { code: 'INSTALLMENT_EXPIRED' },
      request_id,
    });
  });
});
