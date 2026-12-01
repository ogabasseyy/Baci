import { NextResponse } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { paidInterestFixture } from '@/lib/piggyvest/primary-wallet-paid-interest.test-support';
import { piggyvestWebhookEventSchema } from '@/schemas/piggyvest/events';

const mocks = vi.hoisted(() => ({
  primaryInterestWebhookResponse: vi.fn(),
}));

vi.mock('server-only', () => ({}));
vi.mock('@/lib/piggyvest/primary-interest-webhook-response', () => ({
  primaryInterestWebhookResponse: mocks.primaryInterestWebhookResponse,
}));

import { dispatchPrimaryPiggyvestIntake } from './primary-webhook-dispatch';

const event = piggyvestWebhookEventSchema.parse(paidInterestFixture.event);
const rawBody = Buffer.from(JSON.stringify(event));
const pvbWallet = paidInterestFixture.event.pvb_wallet;

describe('dispatchPrimaryPiggyvestIntake ignored business subaccount interest payouts', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('acknowledges ignored business subaccount payouts with 200 after primary declines', async () => {
    mocks.primaryInterestWebhookResponse.mockResolvedValue(null);

    const response = await dispatchPrimaryPiggyvestIntake({
      rawBody,
      signature: 'sig',
      matchedSecret: 'secret',
      event,
      families: ['legacy', 'interest'],
      env: {
        NODE_ENV: 'test',
        PIGGYVEST_IGNORED_BUSINESS_WALLET_IDS: pvbWallet,
      },
      createClient: () => {
        throw new Error('legacy client must not be called');
      },
    });

    expect(response).toBeInstanceOf(Response);
    const res = response as Response;
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ received: true, ignored: true });
    expect(mocks.primaryInterestWebhookResponse).toHaveBeenCalledOnce();
  });

  it('still falls through to legacy when pvb_wallet is not in the ignored list', async () => {
    mocks.primaryInterestWebhookResponse.mockResolvedValue(null);

    const response = await dispatchPrimaryPiggyvestIntake({
      rawBody,
      signature: 'sig',
      matchedSecret: 'secret',
      event,
      families: ['legacy', 'interest'],
      env: {
        NODE_ENV: 'test',
        PIGGYVEST_IGNORED_BUSINESS_WALLET_IDS: 'other-wallet-id',
      },
      createClient: () => {
        throw new Error('legacy client must not be called');
      },
    });

    expect(response).toBeNull();
  });

  it('always prefers primary handling over the ignored list when primary handles the wallet', async () => {
    mocks.primaryInterestWebhookResponse.mockResolvedValue(
      NextResponse.json({ received: true, duplicate: false }, { status: 200 })
    );

    const response = await dispatchPrimaryPiggyvestIntake({
      rawBody,
      signature: 'sig',
      matchedSecret: 'secret',
      event,
      families: ['legacy', 'interest'],
      env: {
        NODE_ENV: 'test',
        PIGGYVEST_IGNORED_BUSINESS_WALLET_IDS: pvbWallet,
      },
      createClient: () => {
        throw new Error('legacy client must not be called');
      },
    });

    expect(response).toBeInstanceOf(Response);
    expect(await (response as Response).json()).toEqual({
      received: true,
      duplicate: false,
    });
  });

  it('acknowledges ignored business subaccount payouts with 200 even on legacy-only key deliveries', async () => {
    const response = await dispatchPrimaryPiggyvestIntake({
      rawBody,
      signature: 'sig',
      matchedSecret: 'secret',
      event,
      families: ['legacy'],
      env: {
        NODE_ENV: 'test',
        PIGGYVEST_IGNORED_BUSINESS_WALLET_IDS: pvbWallet,
      },
      createClient: () => {
        throw new Error('legacy client must not be called');
      },
    });

    expect(response).toBeInstanceOf(Response);
    expect((response as Response).status).toBe(200);
    expect(await (response as Response).json()).toEqual({
      received: true,
      ignored: true,
    });
    expect(mocks.primaryInterestWebhookResponse).not.toHaveBeenCalled();
  });

  it.each([
    ['bank'],
    ['custody'],
  ] as const)('falls through to key-family quarantine for unauthorized %s-only deliveries', async (family) => {
    const response = await dispatchPrimaryPiggyvestIntake({
      rawBody,
      signature: 'sig',
      matchedSecret: 'secret',
      event,
      families: [family],
      env: {
        NODE_ENV: 'test',
        PIGGYVEST_IGNORED_BUSINESS_WALLET_IDS: pvbWallet,
      },
      createClient: () => {
        throw new Error('legacy client must not be called');
      },
    });

    expect(response).toBeNull();
    expect(mocks.primaryInterestWebhookResponse).not.toHaveBeenCalled();
  });
});
