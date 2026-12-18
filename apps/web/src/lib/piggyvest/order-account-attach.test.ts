import { describe, expect, it, vi } from 'vitest';
import type { PiggyvestIntakeClient } from '@/lib/piggyvest/intake-client.types';
import { attachPiggyvestOrderAccount } from './order-account-attach';

vi.mock('server-only', () => ({}));

const event = (overrides: Record<string, unknown> = {}) =>
  ({
    eventType: 'reserve_virtual_account.success',
    pvb_reference: 'BACI-PVINV-1',
    eventData: {
      account_number: '3065954060',
      account_name: 'Ogabassey Services Limited/Ogabassey',
      bank_name: 'POCKET',
      identifier: 'wallet-1',
      provider_reference: 'prov-1',
      ...overrides,
    },
  }) as never;

const clientReturning = (result: unknown) => {
  const rpc = vi.fn().mockResolvedValue(result);
  return { client: { rpc } as unknown as PiggyvestIntakeClient, rpc };
};

describe('attachPiggyvestOrderAccount', () => {
  it('attaches the account number to the requested order', async () => {
    const { client, rpc } = clientReturning({
      data: { outcome: 'attached' },
      error: null,
    });
    await expect(attachPiggyvestOrderAccount(client, event())).resolves.toBe(
      'attached'
    );
    expect(rpc).toHaveBeenCalledWith('attach_piggyvest_order_account', {
      p_reference: 'BACI-PVINV-1',
      p_wallet_identifier: 'wallet-1',
      p_account_number: '3065954060',
      p_account_name: 'Ogabassey Services Limited/Ogabassey',
      p_bank_name: 'POCKET',
      p_provider_reference: 'prov-1',
    });
  });

  it.each([
    'existing',
    'unknown_reference',
    'wallet_mismatch',
    'expired',
  ])('returns the %s business outcome without throwing', async (outcome) => {
    const { client } = clientReturning({ data: { outcome }, error: null });
    await expect(attachPiggyvestOrderAccount(client, event())).resolves.toBe(
      outcome
    );
  });

  it('skips the database when the event cannot be attributed', async () => {
    const { client, rpc } = clientReturning({ data: null, error: null });
    await expect(
      attachPiggyvestOrderAccount(client, event({ account_number: undefined }))
    ).resolves.toBe('unattributable');
    expect(rpc).not.toHaveBeenCalled();
  });

  it('throws on a database error so the webhook retries', async () => {
    const { client } = clientReturning({
      data: null,
      error: { message: 'boom' },
    });
    await expect(attachPiggyvestOrderAccount(client, event())).rejects.toThrow(
      'PIGGYVEST_ORDER_ACCOUNT_ATTACH_FAILED'
    );
  });

  it('throws on an unrecognised outcome', async () => {
    const { client } = clientReturning({
      data: { outcome: 'surprise' },
      error: null,
    });
    await expect(attachPiggyvestOrderAccount(client, event())).rejects.toThrow(
      'PIGGYVEST_ORDER_ACCOUNT_ATTACH_INVALID'
    );
  });
});
