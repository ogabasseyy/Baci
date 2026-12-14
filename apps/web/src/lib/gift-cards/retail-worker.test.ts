import { beforeEach, expect, it, vi } from 'vitest';
import { petrockRetailProducts } from './petrock-retail-products';
import { processRetailGiftCardQueue } from './retail-worker';
import { readGiftCardVoucher, sealGiftCardReplay } from './voucher-evidence';

const mocks = vi.hoisted(() => ({
  store: vi.fn(),
  submit: vi.fn(),
  poll: vi.fn(),
  offer: vi.fn(),
  voucherMail: vi.fn(),
  refundMail: vi.fn(),
  processingMail: vi.fn(),
}));
vi.mock('./petrock-worker-store', () => ({
  createGiftCardWorkerStore: mocks.store,
}));
vi.mock('../imei-providers/petrock/petrock-client', () => ({
  createPetrockClient: () => ({ submitGiftCardOrder: mocks.submit }),
}));
vi.mock('./read-gift-card-petrock-status', () => ({
  readGiftCardPetrockStatus: mocks.poll,
}));
vi.mock('./pilot-petrock-offer', () => ({
  readRetailPetrockOffer: mocks.offer,
}));
vi.mock('./voucher-email', () => ({
  sendGiftCardVoucherEmail: mocks.voucherMail,
}));
vi.mock('./refund-email', () => ({
  sendGiftCardRefundEmail: mocks.refundMail,
}));
vi.mock('./processing-email', () => ({
  sendGiftCardProcessingEmail: mocks.processingMail,
}));

const key = 'a'.repeat(64);
vi.mock('./retail-wallet', () => ({
  getRetailGiftCardFeedbackUrl: () => 'https://ogabassey.com/mock-callback',
  getRetailWorkerConfig: () => ({
    success: true,
    data: {
      petrockUrl: 'https://mock.petrock.biz/',
      evidenceKey: 'a'.repeat(64),
    },
  }),
}));

beforeEach(() => vi.resetAllMocks());

it.each(
  petrockRetailProducts
)('places once and captures a mock $brand $denomination voucher after a missed webhook', async ({
  id: productId,
}) => {
  const id = '50000000-0000-4000-8000-000000000003';
  const order: {
    id: string;
    productId: string;
    supplierUsdCents: number;
    amountKobo: number;
    status: string;
    providerOrderId?: string;
  } = {
    id,
    productId,
    supplierUsdCents: 500,
    amountKobo: 700000,
    status: 'paid',
  };
  const voucher = 'FIXTURE-CODE-123';
  let evidence: string | undefined;
  let notifications = 0;
  let notified = false;
  const store = {
    sql: { end: vi.fn() },
    read: async () => ({ ...order }),
    claim: async () => {
      if (order.status !== 'paid') return null;
      order.status = 'submitting';
      return { ...order };
    },
    recordSubmission: async (_id: string, providerOrderId: string) => {
      order.providerOrderId = providerOrderId;
      order.status = 'submitted';
    },
    recordResult: async (
      _id: string,
      _providerId: string,
      status: string,
      sealed: string
    ) => {
      order.status = status === 'success' ? 'fulfilled' : 'refunded';
      evidence = sealed;
    },
    seal: (replay: string) => sealGiftCardReplay(replay, id, key),
    reserveRetailWork: async () => [
      { id, needs_submission: order.status === 'paid' },
    ],
    refundExpiredUnattempted: async () => false,
  };
  mocks.store.mockReturnValue(store);
  mocks.offer.mockResolvedValue(true);
  mocks.submit.mockResolvedValue({
    ok: true,
    data: { orderUuid: 'fixture-supplier-1' },
  });
  mocks.poll.mockResolvedValue({
    ok: true,
    data: {
      orderUuid: 'fixture-supplier-1',
      referenceId: id,
      status: 'success',
      replay: JSON.stringify({ voucher_code: voucher }),
    },
  });
  mocks.voucherMail.mockImplementation(async () => {
    if (notified || !evidence) return;
    expect(readGiftCardVoucher(evidence, id, key)).toBe(voucher);
    notified = true;
    notifications++;
  });
  await processRetailGiftCardQueue();
  await processRetailGiftCardQueue();
  await processRetailGiftCardQueue();
  expect(mocks.submit).toHaveBeenCalledExactlyOnceWith({
    productId,
    referenceId: id,
    feedbackUrl: 'https://ogabassey.com/mock-callback',
  });
  expect(mocks.poll).toHaveBeenCalledTimes(1);
  expect(order.status).toBe('fulfilled');
  expect(evidence).not.toContain(voucher);
  expect(notifications).toBe(1);
});
