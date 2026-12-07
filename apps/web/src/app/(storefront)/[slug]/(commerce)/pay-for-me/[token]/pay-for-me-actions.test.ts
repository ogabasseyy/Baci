// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const fetchWithCsrfMock = vi.fn();
const loadCreditDirectScriptMock = vi.fn();

vi.mock('@/lib/api-client', () => ({
  fetchWithCsrf: (...args: unknown[]) => fetchWithCsrfMock(...args),
}));

vi.mock('@/lib/credit-direct-client', () => ({
  loadCreditDirectScript: (...args: unknown[]) =>
    loadCreditDirectScriptMock(...args),
}));

import { openPayForMeCreditDirectPopup } from './pay-for-me-actions';

describe('openPayForMeCreditDirectPopup', () => {
  const connectCtor = vi.fn();
  const setupMock = vi.fn();
  const openMock = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    loadCreditDirectScriptMock.mockResolvedValue(undefined);
    connectCtor.mockImplementation(function (this: unknown, config: unknown) {
      return {
        config,
        setup: setupMock,
        open: openMock,
      };
    });
    Object.defineProperty(window, 'Connect', {
      configurable: true,
      value: connectCtor,
    });
  });

  afterEach(() => {
    delete (window as { Connect?: unknown }).Connect;
  });

  it('normalizes mixed-case payer emails consistently for both signing and the Credit Direct SDK payload', async () => {
    fetchWithCsrfMock.mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        signature: 'signed_hex',
        publicKey: 'cd_pub_123',
        sessionId: 'cd_sess_123',
        isLive: true,
        amount: 90000,
        orderId: 'ord-99',
        payerEmail: 'payer@example.com',
      }),
    });

    const onError = vi.fn();
    await openPayForMeCreditDirectPopup({
      token: 'pfm_0123456789abcdef0123456789abcdef',
      merchantSlug: 'ogabassey',
      payerEmail: '  Payer@Example.COM ',
      payerPhone: '08012345678',
      payerName: 'Tunde Balogun',
      items: [
        {
          id: 'item-1',
          name: 'Phone',
          price: 90000,
          quantity: 1,
          image_url: null,
          variant_name: null,
          condition: null,
        },
      ],
      onSuccess: vi.fn(),
      onClose: vi.fn(),
      onError,
    });

    expect(onError).not.toHaveBeenCalled();
    const requestInit = fetchWithCsrfMock.mock.calls[0]?.[1] as {
      body?: string;
    };
    expect(JSON.parse(requestInit.body ?? '{}')).toMatchObject({
      payer_email: 'payer@example.com',
    });
    expect(connectCtor).toHaveBeenCalledWith(
      expect.objectContaining({
        signature: 'signed_hex',
        transaction: expect.objectContaining({
          customerEmail: 'payer@example.com',
          sessionId: 'cd_sess_123',
        }),
      })
    );
    expect(setupMock).toHaveBeenCalledTimes(1);
    expect(openMock).toHaveBeenCalledTimes(1);
  });
});
