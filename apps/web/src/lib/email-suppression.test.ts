import { beforeEach, describe, expect, it, vi } from 'vitest';

const createAdminClientMock = vi.fn();

vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: () => createAdminClientMock(),
}));

import { isEmailSuppressed, recordEmailSuppression } from './email-suppression';

describe('email-suppression', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('returns true when a matching merchant or global suppression row exists', async () => {
    const limitMock = vi.fn().mockResolvedValue({
      data: [{ id: 'sup-1' }],
      error: null,
    });
    const orMock = vi.fn().mockReturnValue({ limit: limitMock });
    const eqMock = vi.fn().mockReturnValue({ or: orMock });
    const selectMock = vi.fn().mockReturnValue({ eq: eqMock });

    createAdminClientMock.mockReturnValue({
      from: vi.fn().mockReturnValue({ select: selectMock }),
    });

    const result = await isEmailSuppressed(
      '  Customer@Example.com ',
      'merchant-1'
    );

    expect(result).toBe(true);
    expect(eqMock).toHaveBeenCalledWith('email', 'customer@example.com');
    expect(orMock).toHaveBeenCalledWith(
      'merchant_id.eq.merchant-1,merchant_id.is.null'
    );
  });

  it('fails open when the suppression client throws', async () => {
    const consoleSpy = vi
      .spyOn(console, 'error')
      .mockImplementation(() => undefined);
    createAdminClientMock.mockImplementation(() => {
      throw new Error('Missing service key');
    });

    const result = await isEmailSuppressed(
      'customer@example.com',
      'merchant-1'
    );

    expect(result).toBe(false);
    consoleSpy.mockRestore();
  });

  it('inserts a new suppression row when none exists', async () => {
    const insertMock = vi.fn().mockResolvedValue({ error: null });
    const maybeSingleMock = vi.fn().mockResolvedValue({
      data: null,
      error: null,
    });
    const eqMerchantMock = vi
      .fn()
      .mockReturnValue({ maybeSingle: maybeSingleMock });
    const eqEmailMock = vi.fn().mockReturnValue({ eq: eqMerchantMock });
    const selectMock = vi.fn().mockReturnValue({ eq: eqEmailMock });

    createAdminClientMock.mockReturnValue({
      from: vi.fn().mockReturnValue({
        select: selectMock,
        insert: insertMock,
      }),
    });

    const result = await recordEmailSuppression({
      email: 'Bounced@Example.com',
      merchantId: 'merchant-1',
      reason: 'hard_bounce',
      source: 'zeptomail_webhook',
    });

    expect(result).toEqual({ recorded: true });
    expect(insertMock).toHaveBeenCalledWith(
      expect.objectContaining({
        email: 'bounced@example.com',
        merchant_id: 'merchant-1',
        reason: 'hard_bounce',
        source: 'zeptomail_webhook',
      })
    );
  });

  it('updates an existing suppression row instead of inserting a duplicate', async () => {
    const eqIdMock = vi.fn().mockResolvedValue({ error: null });
    const updateMock = vi.fn().mockReturnValue({ eq: eqIdMock });
    const maybeSingleMock = vi.fn().mockResolvedValue({
      data: { id: 'sup-99' },
      error: null,
    });
    const isNullMock = vi
      .fn()
      .mockReturnValue({ maybeSingle: maybeSingleMock });
    const eqEmailMock = vi.fn().mockReturnValue({ is: isNullMock });
    const selectMock = vi.fn().mockReturnValue({ eq: eqEmailMock });

    createAdminClientMock.mockReturnValue({
      from: vi.fn().mockReturnValue({
        select: selectMock,
        update: updateMock,
      }),
    });

    const result = await recordEmailSuppression({
      email: 'User@Example.com',
      reason: 'unsubscribed',
      source: 'unsubscribe_route',
    });

    expect(result).toEqual({ recorded: true });
    expect(updateMock).toHaveBeenCalledWith(
      expect.objectContaining({
        reason: 'unsubscribed',
        source: 'unsubscribe_route',
      })
    );
    expect(eqIdMock).toHaveBeenCalledWith('id', 'sup-99');
  });
});
