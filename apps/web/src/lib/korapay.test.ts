import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const reference = 'BAC-PLATFORM1234';
const success = {
  reference,
  currency: 'NGN',
  amount: '5200.00',
  amount_paid: '5200.00',
  status: 'success',
  fee: '78.50',
};
const fetchMock = vi.fn();
beforeEach(() => {
  vi.resetModules();
  vi.stubEnv('KORAPAY_SECRET_KEY', 'platform');
  vi.stubGlobal('fetch', fetchMock);
  fetchMock.mockReset();
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});
describe('shared Kora charges', () => {
  it('verifies the payment reference and preserves the processing fee in major units', async () => {
    const { verifyPayment } = await import('./korapay');
    fetchMock.mockResolvedValue(Response.json({ status: true, data: success }));
    expect(await verifyPayment(reference)).toMatchObject({
      success: true,
      data: { reference, amount: 5200, fee: 78.5 },
    });
    expect(fetchMock).toHaveBeenCalledWith(
      `https://api.korapay.com/merchant/api/v1/charges/${reference}`,
      expect.anything()
    );
  });
  it.each([
    { fee: undefined },
    { fee: '-1' },
    { fee: 'nan' },
    { fee: '6000' },
    { amount_accepted: '5199.99' },
    { reference: 'other' },
    { amount_paid: '5199.99' },
  ])('rejects incomplete or contradictory successful charges %j', async (patch) => {
    const { verifyPayment } = await import('./korapay');
    fetchMock.mockResolvedValue(
      Response.json({ status: true, data: { ...success, ...patch } })
    );
    expect(await verifyPayment(reference)).toMatchObject({ success: false });
  });
  it('rejects a platform key duplicated from the dedicated account before charging other merchants', async () => {
    vi.stubEnv('OGABASSEY_KORAPAY_SECRET_KEY', 'platform');
    const { initializePayment } = await import('./korapay');
    await expect(
      initializePayment({
        amount: 500,
        currency: 'NGN',
        reference,
        customer: { name: 'Buyer', email: 'buyer@example.org' },
      })
    ).rejects.toThrow();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

it.each([
  ['5278.50', true],
  ['5200.00', false],
  [undefined, false],
  ['5278.51', false],
  ['5278.49', false],
] as const)('checks that paid amount %s covers the wallet principal plus Kora fee', async (paid, ok) => {
  const { verifyPayment } = await import('./korapay');
  const ref = 'WAL-KC-ABCDEFGHIJKL';
  fetchMock.mockResolvedValue(
    Response.json({
      status: true,
      data: {
        ...success,
        reference: ref,
        amount_paid: paid,
        amount_accepted: '5200.00',
      },
    })
  );
  const result = await verifyPayment(ref);
  expect(result.success).toBe(ok);
  if (ok)
    expect(result).toMatchObject({
      data: { amount: 5200, fee: 78.5, amount_paid: 5278.5 },
    });
});
it('preserves the original fee policy for previously initialized wallet deposits', async () => {
  const { verifyPayment } = await import('./korapay');
  const ref = 'WAL-ABCDEFGHIJKL';
  fetchMock.mockResolvedValue(
    Response.json({ status: true, data: { ...success, reference: ref } })
  );
  expect((await verifyPayment(ref)).success).toBe(true);
});
it('rejects checkout URLs for a different charge reference', async () => {
  const { initializePayment } = await import('./korapay');
  fetchMock.mockResolvedValue(
    Response.json({
      status: true,
      data: {
        reference: 'other',
        checkout_url: 'https://checkout.korapay.com/pay',
      },
    })
  );
  await expect(
    initializePayment({
      amount: 500,
      currency: 'NGN',
      reference,
      customer: { name: 'Buyer', email: 'buyer@example.org' },
    })
  ).rejects.toThrow();
});

it('requires an explicit boolean success from Kora before accepting charge evidence', async () => {
  const { verifyPayment } = await import('./korapay');
  fetchMock.mockResolvedValue(
    Response.json({ status: 'false', data: success })
  );
  expect((await verifyPayment(reference)).success).toBe(false);
});
