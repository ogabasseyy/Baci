import { expect, it, vi } from 'vitest';
import { reconcileGiftCardOrder, runGiftCardWorker } from './petrock-worker';

const paid = {
  id: 'quote-1',
  productId: '2844',
  amountKobo: 1673573,
  status: 'paid' as const,
};
const setup = () => ({
  claim: vi.fn().mockResolvedValue(paid),
  read: vi.fn().mockResolvedValue(paid),
  recordSubmission: vi.fn(),
  recordResult: vi.fn(),
  verifySupplierPrice: vi.fn().mockResolvedValue(true),
  submit: vi
    .fn()
    .mockResolvedValue({ ok: true, data: { orderUuid: 'supplier-1' } }),
  poll: vi.fn(),
  seal: vi.fn().mockReturnValue('ciphertext'),
});

it('uses one durable submission claim across concurrent attempts and retains an unknown outcome', async () => {
  const deps = setup();
  deps.claim.mockResolvedValueOnce(paid).mockResolvedValue(null);
  deps.submit.mockRejectedValue(new Error('connection reset'));
  await Promise.all([
    runGiftCardWorker({ mode: 'submit', orderId: paid.id }, deps),
    runGiftCardWorker({ mode: 'submit', orderId: paid.id }, deps),
  ]);
  expect(deps.submit).toHaveBeenCalledExactlyOnceWith(paid);
  expect(deps.recordSubmission).toHaveBeenCalledExactlyOnceWith(paid.id, null);
});

it('skips wallet-order claim and supplier placement when the cost cannot be verified', async () => {
  const deps = setup();
  deps.read.mockResolvedValue(paid);
  deps.verifySupplierPrice.mockResolvedValue(false);
  expect(
    await runGiftCardWorker({ mode: 'submit', orderId: paid.id }, deps)
  ).toEqual({ status: 'price_unverified' });
  expect(deps.claim).not.toHaveBeenCalled();
  expect(deps.submit).not.toHaveBeenCalled();
});

it('captures a verified terminal replay encrypted and returns only redacted metadata', async () => {
  const deps = setup();
  deps.read.mockResolvedValue({
    ...paid,
    status: 'submitted',
    providerOrderId: 'supplier-1',
  });
  deps.poll.mockResolvedValue({
    ok: true,
    data: {
      orderUuid: 'supplier-1',
      referenceId: paid.id,
      status: 'success',
      replay: 'SECRET-VOUCHER',
    },
  });
  const result = await runGiftCardWorker(
    { mode: 'poll', orderId: paid.id },
    deps
  );
  expect(result).toEqual({
    status: 'captured',
    providerStatus: 'success',
    replay: '[redacted]',
  });
  expect(deps.seal).toHaveBeenCalledExactlyOnceWith('SECRET-VOUCHER', paid.id);
  expect(deps.recordResult).toHaveBeenCalledExactlyOnceWith(
    paid.id,
    'supplier-1',
    'success',
    'ciphertext'
  );
  expect(JSON.stringify(result)).not.toContain('SECRET-VOUCHER');
});

it('flags missing reference separately without exposing or capturing the replay', async () => {
  const deps = setup();
  deps.read.mockResolvedValue({
    ...paid,
    status: 'submitted',
    providerOrderId: 'supplier-1',
  });
  deps.poll.mockResolvedValue({
    ok: true,
    data: {
      orderUuid: 'supplier-1',
      status: 'success',
      replay: 'SECRET-VOUCHER',
    },
  });
  await expect(
    runGiftCardWorker({ mode: 'poll', orderId: paid.id }, deps)
  ).resolves.toEqual({ status: 'review', reason: 'missing_reference' });
  expect(deps.seal).not.toHaveBeenCalled();
  expect(deps.recordResult).not.toHaveBeenCalled();
  expect(deps.submit).not.toHaveBeenCalled();
});

it.each([
  null,
  '',
  '   ',
])('returns review for invalid terminal replay evidence %j', async (replay) => {
  const deps = setup();
  deps.read.mockResolvedValue({
    ...paid,
    status: 'submitted',
    providerOrderId: 'supplier-1',
  });
  deps.poll.mockResolvedValue({
    ok: true,
    data: {
      orderUuid: 'supplier-1',
      referenceId: paid.id,
      status: 'success',
      replay,
    },
  });
  await expect(
    runGiftCardWorker({ mode: 'poll', orderId: paid.id }, deps)
  ).resolves.toEqual({ status: 'review', reason: 'invalid_replay' });
  expect(deps.recordResult).not.toHaveBeenCalled();
});

it('captures a confirmed rejection with an echoed supplier order ID and no merchant reference', async () => {
  const deps = setup();
  deps.read.mockResolvedValue({
    ...paid,
    status: 'submitted',
    providerOrderId: 'supplier-1',
  });
  deps.poll.mockResolvedValue({
    ok: true,
    data: { orderUuid: 'supplier-1', status: 'reject', replay: '' },
  });
  await expect(
    runGiftCardWorker({ mode: 'poll', orderId: paid.id }, deps)
  ).resolves.toEqual({
    status: 'captured',
    providerStatus: 'reject',
    replay: '[redacted]',
  });
  expect(deps.recordResult).toHaveBeenCalledExactlyOnceWith(
    paid.id,
    'supplier-1',
    'reject',
    'ciphertext'
  );
});

it('waits for a pending order that lacks a reference without recording a result', async () => {
  const deps = setup();
  deps.read.mockResolvedValue({
    ...paid,
    status: 'submitted',
    providerOrderId: 'supplier-1',
  });
  deps.poll.mockResolvedValue({
    ok: true,
    data: { orderUuid: 'supplier-1', status: 'in-process', replay: '' },
  });
  await expect(
    runGiftCardWorker({ mode: 'poll', orderId: paid.id }, deps)
  ).resolves.toEqual({ status: 'pending' });
  expect(deps.recordResult).not.toHaveBeenCalled();
  expect(deps.submit).not.toHaveBeenCalled();
});

const submitted = {
  ...paid,
  status: 'submitted',
  providerOrderId: 'supplier-1',
};

it.each([
  ['reject', 'Order Rejected'],
] as const)('captures a verified %s when a matched callback supplies both omitted IDs', async (status, replay) => {
  const deps = setup();
  deps.read.mockResolvedValue(submitted);
  deps.poll.mockResolvedValue({
    ok: true,
    data: { orderUuid: submitted.providerOrderId, status, replay },
  });
  const callback = {
    orderId: paid.id,
    providerOrderId: submitted.providerOrderId,
    status,
  };
  await expect(
    reconcileGiftCardOrder(paid.id, deps, callback)
  ).resolves.toEqual({
    status: 'captured',
    providerStatus: status,
    replay: '[redacted]',
  });
  expect(deps.poll).toHaveBeenCalledExactlyOnceWith(submitted.providerOrderId);
  expect(deps.seal).toHaveBeenCalledExactlyOnceWith(replay, paid.id);
  expect(deps.recordResult).toHaveBeenCalledExactlyOnceWith(
    paid.id,
    submitted.providerOrderId,
    status,
    'ciphertext'
  );
});

it('leaves callback success for review when the authenticated reply omits the merchant reference', async () => {
  const deps = setup();
  deps.read.mockResolvedValue(submitted);
  deps.poll.mockResolvedValue({
    ok: true,
    data: {
      orderUuid: submitted.providerOrderId,
      status: 'success',
      replay: 'synthetic',
    },
  });
  await expect(
    reconcileGiftCardOrder(paid.id, deps, {
      orderId: paid.id,
      providerOrderId: submitted.providerOrderId,
      status: 'success',
    })
  ).resolves.toEqual({ status: 'review', reason: 'missing_reference' });
  expect(deps.recordResult).not.toHaveBeenCalled();
});

it('waits for the submission receipt and acknowledges a replay after settlement', async () => {
  const deps = setup();
  deps.read
    .mockResolvedValueOnce({ ...paid, status: 'submitting' })
    .mockResolvedValueOnce({ ...submitted, status: 'refunded' });
  const callback = {
    orderId: paid.id,
    providerOrderId: submitted.providerOrderId,
    status: 'reject' as const,
  };
  await expect(
    reconcileGiftCardOrder(paid.id, deps, callback)
  ).resolves.toEqual({ status: 'pending' });
  await expect(
    reconcileGiftCardOrder(paid.id, deps, callback)
  ).resolves.toEqual({ status: 'already_settled' });
  expect(deps.poll).not.toHaveBeenCalled();
  expect(deps.recordResult).not.toHaveBeenCalled();
});

it('refuses a callback for a different supplier order before reading Petrock', async () => {
  const deps = setup();
  deps.read.mockResolvedValue(submitted);
  const callback = {
    orderId: paid.id,
    providerOrderId: 'another-order',
    status: 'success' as const,
  };
  await expect(
    reconcileGiftCardOrder(paid.id, deps, callback)
  ).resolves.toEqual({
    status: 'review',
    reason: 'order_mismatch',
  });
  expect(deps.poll).not.toHaveBeenCalled();
  expect(deps.recordResult).not.toHaveBeenCalled();
});

it.each([
  [{ status: 'reject' }, 'status_mismatch'],
  [{ referenceId: 'another-reference' }, 'reference_mismatch'],
  [{ orderUuid: 'another-order' }, 'order_mismatch'],
] as const)('leaves the wallet untouched when the authenticated response conflicts (%s)', async (fields, reason) => {
  const deps = setup();
  deps.read.mockResolvedValue(submitted);
  deps.poll.mockResolvedValue({
    ok: true,
    data: {
      orderUuid: submitted.providerOrderId,
      status: 'success',
      replay: 'synthetic',
      ...fields,
    },
  });
  const callback = {
    orderId: paid.id,
    providerOrderId: submitted.providerOrderId,
    status: 'success' as const,
  };
  await expect(
    reconcileGiftCardOrder(paid.id, deps, callback)
  ).resolves.toEqual({ status: 'review', reason });
  expect(deps.recordResult).not.toHaveBeenCalled();
});

it.each([
  ['invalid_response', 'invalid_status_response'],
  ['network', 'poll_unverified'],
] as const)('keeps the wallet unchanged when status verification returns %s', async (kind, reason) => {
  const deps = setup();
  deps.read.mockResolvedValue(submitted);
  deps.poll.mockResolvedValue({ ok: false, kind });
  await expect(reconcileGiftCardOrder(paid.id, deps)).resolves.toEqual({
    status: 'review',
    reason,
  });
  expect(deps.recordResult).not.toHaveBeenCalled();
});
