import { expect, it, vi } from 'vitest';
import { reconcileGiftCardOrder } from './reconcile-gift-card-order';

const paid = {
  id: 'quote-1',
  productId: '3633',
  amountKobo: 650000,
  status: 'paid',
};
const setup = () => ({
  read: vi.fn(),
  poll: vi.fn(),
  recordResult: vi.fn(),
  seal: vi.fn().mockReturnValue('ciphertext'),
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
    .mockResolvedValueOnce(paid)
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

it.each([
  ['wrong-order', 'reject', 'order_mismatch'],
  ['supplier-1', 'success', 'status_mismatch'],
] as const)('reports conflicting callbacks for already-refunded orders (%s, %s)', async (providerOrderId, status, reason) => {
  const deps = setup();
  deps.read.mockResolvedValue({ ...submitted, status: 'refunded' });
  await expect(
    reconcileGiftCardOrder(paid.id, deps, {
      orderId: paid.id,
      providerOrderId,
      status,
    })
  ).resolves.toEqual({ status: 'review', reason });
  expect(deps.poll).not.toHaveBeenCalled();
  expect(deps.recordResult).not.toHaveBeenCalled();
});

it('holds unknown submissions for reconciliation without adopting the callback supplier ID', async () => {
  const deps = setup();
  deps.read.mockResolvedValue({ ...paid, status: 'submission_unknown' });
  await expect(
    reconcileGiftCardOrder(paid.id, deps, {
      orderId: paid.id,
      providerOrderId: 'unverified-supplier-1',
      status: 'reject',
    })
  ).resolves.toEqual({ status: 'submission_unknown' });
  expect(deps.poll).not.toHaveBeenCalled();
  expect(deps.recordResult).not.toHaveBeenCalled();
});

it.each([
  '2844',
  '3633',
])('limits the receipt without echoed identifiers to the verified product (%s)', async (productId) => {
  const deps = setup();
  deps.read.mockResolvedValue({ ...submitted, productId });
  deps.poll.mockResolvedValue({
    ok: true,
    data: {
      orderUuid: submitted.providerOrderId,
      replay: 'FAKE0CODE123\n SN',
      status: 'success',
      legacyPlayStationSuccess: true,
    },
  });

  const result = await reconcileGiftCardOrder(paid.id, deps);
  if (productId === '2844') {
    expect(result).toEqual({
      status: 'captured',
      providerStatus: 'success',
      replay: '[redacted]',
    });
    expect(deps.recordResult).toHaveBeenCalledOnce();
  } else {
    expect(result).toEqual({
      status: 'review',
      reason: 'invalid_status_response',
    });
    expect(deps.recordResult).not.toHaveBeenCalled();
  }
});
