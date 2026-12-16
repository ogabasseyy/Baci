import { beforeEach, expect, it, vi } from 'vitest';
import { merchantJourney } from './merchant-journey';

const mock = vi.hoisted(() => ({
  rpc: vi.fn(),
  oxygen: vi.fn(),
  post: vi.fn(),
}));
vi.mock('@/lib/supabase/public', () => ({
  createPublicClient: () => ({ rpc: mock.rpc }),
}));
vi.mock('@/lib/payments/oxygen/chat-availability', () => ({
  isChatOxygenMerchantAvailable: mock.oxygen,
}));
const tenant = {
  merchantId: 'one',
  merchantSlug: 'ogabassey',
  currencyCode: 'NGN',
  agenticCheckoutEnabled: true,
};
const read = (
  situation: 'no_credit' | 'compare_plans' | 'instalments' | 'save_first',
  creditDeclined = false
) =>
  merchantJourney(
    tenant,
    { situation, creditDeclined },
    new AbortController().signal
  );
function settings(save: boolean, credit: boolean, id = 'one') {
  mock.rpc.mockResolvedValue({
    data: [
      {
        resolution_status: 'found',
        merchant_data: { id, slug: 'ogabassey', is_published: true },
        feature_settings: {
          customer_device_savings_enabled: save,
          oxygen_enabled: credit,
        },
      },
    ],
  });
}
beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv('OGABASSEY_VPS_CHAT_ENABLED', 'true');
  vi.stubEnv('OGABASSEY_VPS_CHAT_TOKEN', 'a'.repeat(42));
  vi.stubGlobal('fetch', mock.post);
  mock.oxygen.mockResolvedValue(true);
  settings(true, true);
  mock.post.mockImplementation(async () =>
    Response.json({
      version: 1,
      location: 'one',
      actions: ['device_savings', 'instalments'],
    })
  );
});
it('offers both paths only when available and sends no conversation', async () => {
  const text = await read('compare_plans');
  expect(text).toContain('Savings Wallet');
  expect(text).toContain('Pay Small Small');
  expect(JSON.parse(mock.post.mock.calls[0][1].body)).toEqual({
    location: 'one',
    situation: 'compare_plans',
    enabled: { device_savings: true, instalments: true },
    credit_declined: false,
  });
});
it('honours a refusal even if the connector returns credit', async () => {
  expect(await read('no_credit')).not.toContain('Pay Small Small');
  expect(await read('compare_plans', true)).not.toContain('Pay Small Small');
});
it('filters out disabled features independently', async () => {
  settings(false, true);
  expect(await read('compare_plans')).not.toContain('Savings Wallet');
  settings(true, false);
  expect(await read('compare_plans')).toContain('Savings Wallet');
  expect(await read('compare_plans')).not.toContain('Pay Small Small');
  settings(true, true);
  mock.oxygen.mockResolvedValue(false);
  expect(await read('instalments')).not.toContain('Pay Small Small');
});
it('rejects wrong stores, untrusted service IDs and unavailable policy', async () => {
  settings(true, true, 'other');
  expect(await read('save_first')).toContain(
    'I can’t confirm a payment plan for this store'
  );
  expect(mock.post).not.toHaveBeenCalled();
  settings(true, true);
  for (const result of [
    { location: 'other', version: 1, actions: ['device_savings'] },
    { location: 'one', version: 1, actions: ['https://example.org'] },
  ]) {
    mock.post.mockResolvedValueOnce(Response.json(result));
    expect(await read('save_first')).toContain(
      'I can’t confirm a payment plan for this store'
    );
  }
  mock.post.mockRejectedValueOnce(Error());
  expect(await read('save_first')).toContain(
    'I can’t confirm a payment plan for this store'
  );
});
it('explains the timing tradeoff when the shopper declines credit', async () => {
  const text = await read('no_credit');
  expect(text).toContain('pay in full');
  expect(text).not.toContain('Pay Small Small');
});
it('can still offer verified savings if the lending check fails', async () => {
  mock.oxygen.mockRejectedValueOnce(new Error('provider unavailable'));
  const reply = await read('compare_plans');
  expect(reply).toContain('Savings Wallet');
  expect(reply).not.toContain('Pay Small Small');
});
it('directs eligible customers to the app instead of the web balance page', async () => {
  const text = await read('save_first');
  expect(text).toContain('Ogabassey app');
  expect(text).toContain('Start Savings');
  expect(text).not.toContain('/wallet');
});
it('answers direct availability questions after a refusal without recommending or reopening credit', async () => {
  const reply = await read('instalments', true);
  expect(reply).toContain('Pay Small Small');
  expect(reply).toContain('borrowing');
  expect(reply).not.toMatch(/apply|add it to your cart/i);
  expect(mock.post).not.toHaveBeenCalled();
  settings(true, false);
  expect(await read('instalments', true)).not.toContain('Pay Small Small');
});

it('answers a savings shopper without enabling a loan even when the connector returns one', async () => {
  const ask = (
    situation: 'instalments' | 'compare_plans' | 'compare_methods' | 'need_now'
  ) =>
    merchantJourney(
      tenant,
      { situation, creditDeclined: false, savingsPreferred: true },
      new AbortController().signal
    );
  const facts = await ask('instalments');
  expect(facts).toContain('borrowing');
  expect(facts).not.toMatch(/checkout|avoid credit|apply/);
  expect(await ask('need_now')).toContain('pay in full');
  expect(mock.post).not.toHaveBeenCalled();
  const advice = await ask('compare_plans');
  expect(advice).toContain('Savings Wallet');
  expect(advice).not.toContain('Pay Small Small');
  expect(JSON.parse(mock.post.mock.calls[0][1].body)).toMatchObject({
    enabled: { instalments: false },
    credit_declined: false,
  });
  const comparison = await ask('compare_methods');
  expect(comparison).toContain('Pay Small Small');
  expect(comparison).toContain('Savings Wallet');
  expect(comparison).not.toMatch(/checkout|apply/);
});
it('compares verified facts even when there is no savings offer to request', async () => {
  settings(false, true);
  const compare = () =>
    merchantJourney(
      tenant,
      { situation: 'compare_methods', creditDeclined: true },
      new AbortController().signal
    );
  const text = await compare();
  expect(text).toContain('Pay Small Small');
  expect(text).toContain('saving');
  expect(text).not.toMatch(/apply|checkout|Start Savings/);
  expect(mock.post).not.toHaveBeenCalled();
  settings(false, false);
  expect(await compare()).not.toContain('Pay Small Small');
});
it.each([
  [true, false],
  [false, true],
  [true, true],
])('compares without application steps with savings %s and credit %s', async (save, credit) => {
  settings(save, credit);
  const text = await merchantJourney(
    tenant,
    { situation: 'compare_methods', creditDeclined: false },
    new AbortController().signal
  );
  expect(text.includes('Pay Small Small')).toBe(credit);
  expect(text.includes('Savings Wallet')).toBe(save);
  expect(text).toMatch(/savings|Savings/);
  expect(text).not.toMatch(/apply|checkout|Start Savings/);
  expect(mock.post).not.toHaveBeenCalled();
});
