import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const runZeptoMailTransportMock = vi.fn();

vi.mock('@/lib/zeptomail-retry', () => ({
  runZeptoMailTransport: (...args: unknown[]) =>
    runZeptoMailTransportMock(...args),
}));

import { sendMerchantAgentReminderEmail } from './reminder-email-sender';

describe('sendMerchantAgentReminderEmail', () => {
  const originalToken = process.env.ZEPTOMAIL_TOKEN;
  const originalDomain = process.env.ZEPTOMAIL_FROM_DOMAIN;

  beforeEach(() => {
    vi.clearAllMocks();
    process.env.ZEPTOMAIL_TOKEN = 'Zoho-enczapikey test-token';
    process.env.ZEPTOMAIL_FROM_DOMAIN = 'usebaci.com';
  });

  afterEach(() => {
    if (originalToken === undefined) delete process.env.ZEPTOMAIL_TOKEN;
    else process.env.ZEPTOMAIL_TOKEN = originalToken;
    if (originalDomain === undefined) delete process.env.ZEPTOMAIL_FROM_DOMAIN;
    else process.env.ZEPTOMAIL_FROM_DOMAIN = originalDomain;
  });

  it('rejects invalid recipient and reply-to addresses before transport', async () => {
    const badRecipient = await sendMerchantAgentReminderEmail({
      to: 'not-an-email',
      subject: 'Reminder',
      htmlContent: '<p>Hi</p>',
    });
    expect(badRecipient.success).toBe(false);
    expect(runZeptoMailTransportMock).not.toHaveBeenCalled();

    const badReplyTo = await sendMerchantAgentReminderEmail({
      to: 'buyer@example.com',
      replyTo: 'bad-reply',
      subject: 'Reminder',
      htmlContent: '<p>Hi</p>',
    });
    expect(badReplyTo.success).toBe(false);
    expect(runZeptoMailTransportMock).not.toHaveBeenCalled();
  });

  it('dispatches via runZeptoMailTransport with platform orders sender and returns messageId', async () => {
    const beforeTransportDispatch = vi.fn().mockResolvedValue(undefined);
    runZeptoMailTransportMock.mockImplementation(async (args) => {
      expect(args.resolveToken()).toBe('Zoho-enczapikey test-token');
      expect(args.sender).toEqual({
        address: 'orders@usebaci.com',
        name: 'Ogabassey',
        usedMerchantDomain: false,
      });
      await args.beforeTransportDispatch?.();
      return { ok: { success: true, messageId: 'zm-123' } };
    });

    const result = await sendMerchantAgentReminderEmail({
      to: 'buyer@example.com',
      toName: 'Ada',
      subject: 'Payment Reminder',
      htmlContent: '<p>Pay</p>',
      textContent: 'Pay',
      fromName: 'Ogabassey',
      clientReference: 'ref-1',
      beforeTransportDispatch,
    });

    expect(beforeTransportDispatch).toHaveBeenCalledTimes(1);
    expect(result).toEqual({ success: true, messageId: 'zm-123' });
  });

  it('propagates deliveryOutcome unknown on indeterminate transport failures', async () => {
    runZeptoMailTransportMock.mockResolvedValue({
      failed: {
        message: 'timeout',
        code: 'ZEPTOMAIL_DELIVERY_OUTCOME_UNKNOWN',
      },
      deliveryOutcomeUnknown: true,
      attempts: 1,
      finalSenderAddress: 'orders@usebaci.com',
    });

    const result = await sendMerchantAgentReminderEmail({
      to: 'buyer@example.com',
      subject: 'Payment Reminder',
      htmlContent: '<p>Pay</p>',
    });

    expect(result).toEqual({
      success: false,
      deliveryOutcome: 'unknown',
      error: 'timeout',
      errorCode: 'ZEPTOMAIL_DELIVERY_OUTCOME_UNKNOWN',
    });
  });
});
