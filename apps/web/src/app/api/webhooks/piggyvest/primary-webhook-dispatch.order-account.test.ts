import { beforeEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  custody: vi.fn(),
  interest: vi.fn(),
  bank: vi.fn(),
  inflow: vi.fn(),
}));
vi.mock('server-only', () => ({}));
vi.mock('@/lib/piggyvest/primary-wallet-card-custody-intake-dispatch', () => ({
  dispatchPrimaryCardSignedCustodyIntake: mocks.custody,
}));
vi.mock('@/lib/piggyvest/primary-interest-webhook-response', () => ({
  primaryInterestWebhookResponse: mocks.interest,
}));
vi.mock('@/lib/piggyvest/primary-wallet-bank-inbox-intake', () => ({
  dispatchPrimaryWalletBankInboxIntake: mocks.bank,
}));
vi.mock('@/lib/piggyvest/primary-wallet-inflow-dispatch', () => ({
  dispatchPrimaryWalletInflow: mocks.inflow,
}));

import { OGABASSEY_MERCHANT_ID } from '@/config/ogabassey';
import { dispatchPrimaryPiggyvestIntake } from './primary-webhook-dispatch';

const base = {
  rawBody: Buffer.from('{}'),
  signature: '0'.repeat(128),
  matchedSecret: 'fixture-secret',
  families: ['legacy', 'bank'] as ('legacy' | 'bank')[],
};

const inflow = {
  eventType: 'bank-transfer.inflow.success',
  pvb_reference: 'pvb-ref-1',
  eventData: { amount: 5000000, recipient_bank_account_number: '1000000001' },
} as never;

const reserve = {
  eventType: 'reserve_virtual_account.success',
  pvb_reference: 'req-1',
  eventData: {
    account_number: '1000000001',
    identifier: 'wallet-1',
    account_name: 'Acme/Store',
    bank_name: 'POCKET',
    provider_reference: 'prov-1',
  },
} as never;

function client(rpc: ReturnType<typeof vi.fn>) {
  return () => ({ rpc }) as never;
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.custody.mockResolvedValue({ response: null });
  mocks.interest.mockResolvedValue(null);
  mocks.bank.mockResolvedValue({ response: null });
  mocks.inflow.mockResolvedValue('credited');
});

it('claims an order-account inflow before any wallet or bank-inbox handling', async () => {
  const rpc = vi
    .fn()
    .mockResolvedValue({ data: { outcome: 'received' }, error: null });
  const response = await dispatchPrimaryPiggyvestIntake({
    ...base,
    event: inflow,
    createClient: client(rpc),
    env: { NODE_ENV: 'test' },
  });
  expect((response as Response).status).toBe(200);
  expect(rpc).toHaveBeenCalledWith('claim_piggyvest_order_account_inflow', {
    p_account_number: '1000000001',
    p_amount_kobo: 5000000,
    p_reference: 'pvb-ref-1',
    p_merchant_id: OGABASSEY_MERCHANT_ID,
  });
  expect(mocks.bank).not.toHaveBeenCalled();
  expect(mocks.inflow).not.toHaveBeenCalled();
});

it('acknowledges a mismatched order-account payment (review) without crediting a wallet', async () => {
  const rpc = vi.fn().mockResolvedValue({
    data: { outcome: 'review', reason: 'amount_mismatch' },
    error: null,
  });
  const response = await dispatchPrimaryPiggyvestIntake({
    ...base,
    event: inflow,
    createClient: client(rpc),
    env: { NODE_ENV: 'test' },
  });
  expect((response as Response).status).toBe(200);
  expect(mocks.inflow).not.toHaveBeenCalled();
});

it('falls through to wallet handling only when the account is not an order account', async () => {
  const rpc = vi
    .fn()
    .mockResolvedValue({ data: { outcome: 'none' }, error: null });
  await dispatchPrimaryPiggyvestIntake({
    ...base,
    event: inflow,
    createClient: client(rpc),
    env: { NODE_ENV: 'test' },
  });
  expect(mocks.inflow).toHaveBeenCalledTimes(1);
});

it('answers a retryable 503, not a fall-through, when the order-account lookup errors', async () => {
  const rpc = vi.fn().mockResolvedValue({
    data: null,
    error: { code: 'PGRST_UNAVAILABLE', message: 'x' },
  });
  const response = await dispatchPrimaryPiggyvestIntake({
    ...base,
    event: inflow,
    createClient: client(rpc),
    env: { NODE_ENV: 'test' },
  });
  expect((response as Response).status).toBe(503);
  expect(mocks.bank).not.toHaveBeenCalled();
  expect(mocks.inflow).not.toHaveBeenCalled();
});

it('defers an order-account inflow while the kill switch is on, without touching the database', async () => {
  const rpc = vi.fn();
  const response = await dispatchPrimaryPiggyvestIntake({
    ...base,
    event: inflow,
    createClient: client(rpc),
    env: { NODE_ENV: 'test', PIGGYVEST_KILL_SWITCH: 'true' },
  });
  expect((response as Response).status).toBe(503);
  expect(rpc).not.toHaveBeenCalled();
  expect(mocks.inflow).not.toHaveBeenCalled();
});

it('attaches the account on reserve_virtual_account.success and acknowledges', async () => {
  const rpc = vi
    .fn()
    .mockResolvedValue({ data: { outcome: 'attached' }, error: null });
  const response = await dispatchPrimaryPiggyvestIntake({
    ...base,
    event: reserve,
    createClient: client(rpc),
    env: { NODE_ENV: 'test' },
  });
  expect((response as Response).status).toBe(200);
  expect(rpc).toHaveBeenCalledWith('attach_piggyvest_order_account', {
    p_reference: 'req-1',
    p_wallet_identifier: 'wallet-1',
    p_account_number: '1000000001',
    p_account_name: 'Acme/Store',
    p_bank_name: 'POCKET',
    p_provider_reference: 'prov-1',
  });
});

it('acknowledges a replayed attach as existing', async () => {
  const rpc = vi
    .fn()
    .mockResolvedValue({ data: { outcome: 'existing' }, error: null });
  const response = await dispatchPrimaryPiggyvestIntake({
    ...base,
    event: reserve,
    createClient: client(rpc),
    env: { NODE_ENV: 'test' },
  });
  expect((response as Response).status).toBe(200);
});

it('leaves an unknown reference to the existing deferral (no 503 loop)', async () => {
  const rpc = vi
    .fn()
    .mockResolvedValue({ data: { outcome: 'unknown_reference' }, error: null });
  const response = await dispatchPrimaryPiggyvestIntake({
    ...base,
    event: reserve,
    createClient: client(rpc),
    env: { NODE_ENV: 'test' },
  });
  expect(response).toBeNull();
});

it.each([
  ['interest', ['interest']],
  ['custody', ['custody']],
  ['interest and custody', ['interest', 'custody']],
] as const)('never claims or attaches for an inflow or reserve signed only by %s', async (_name, families) => {
  for (const event of [inflow, reserve]) {
    const rpc = vi.fn();
    await dispatchPrimaryPiggyvestIntake({
      ...base,
      families: [...families],
      event,
      createClient: client(rpc),
      env: { NODE_ENV: 'test' },
    });
    expect(rpc).not.toHaveBeenCalled();
  }
  expect(mocks.bank).not.toHaveBeenCalled();
});

it('still drives the order-account RPCs for a bank-only or legacy-only signature', async () => {
  for (const families of [['bank'], ['legacy']] as const) {
    const rpc = vi
      .fn()
      .mockResolvedValue({ data: { outcome: 'received' }, error: null });
    await dispatchPrimaryPiggyvestIntake({
      ...base,
      families: [...families],
      event: inflow,
      createClient: client(rpc),
      env: { NODE_ENV: 'test' },
    });
    expect(rpc).toHaveBeenCalledTimes(1);
  }
});
