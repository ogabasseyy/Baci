import { afterEach, expect, it, vi } from 'vitest';
import {
  reconcileGiftCardCallback,
  reconcileGiftCardPilotOrder,
} from './petrock-reconciliation';

const { postgres, getOrder, sendRefundEmail, sendVoucherEmail } = vi.hoisted(
  () => ({
    postgres: vi.fn(),
    getOrder: vi.fn(),
    sendRefundEmail: vi.fn(),
    sendVoucherEmail: vi.fn(),
  })
);
vi.mock('postgres', () => ({ default: postgres }));
vi.mock('../imei-providers/petrock/petrock-client', () => ({
  createPetrockClient: () => ({ getOrder }),
}));
vi.mock('./refund-email', () => ({
  sendGiftCardRefundEmail: sendRefundEmail,
}));
vi.mock('./processing-email', () => ({ sendGiftCardProcessingEmail: vi.fn() }));
vi.mock('./voucher-email', () => ({
  sendGiftCardVoucherEmail: sendVoucherEmail,
}));

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetAllMocks();
});

it('reports invalid webhook configuration without opening a connection', async () => {
  vi.stubEnv('GIFT_CARD_WEBHOOK_DATABASE_URL', '');
  await expect(
    reconcileGiftCardCallback({
      orderId: 'e7d31ac0-c996-4a22-a362-fc9ba7177731',
      providerOrderId: 'supplier-1',
      status: 'reject',
    })
  ).resolves.toEqual({ status: 'configuration_unavailable' });
  expect(postgres).not.toHaveBeenCalled();
  expect(getOrder).not.toHaveBeenCalled();
});

it.each([
  [true, true],
  [false, true],
  [true, false],
])('uses the restricted role when capture succeeds: %s, webhook: %s', async (captureSucceeded, withWebhook) => {
  const orderId = 'e7d31ac0-c996-4a22-a362-fc9ba7177731';
  const callback = {
    orderId,
    providerOrderId: 'supplier-1',
    status: 'reject' as const,
  };
  const pooler = 'postgres://worker:fixture@pooler.example:5432/postgres';
  const ca = '-----BEGIN CERTIFICATE-----\nfixture\n-----END CERTIFICATE-----';
  vi.stubEnv('GIFT_CARD_WEBHOOK_DATABASE_URL', pooler);
  vi.stubEnv('GIFT_CARD_WEBHOOK_DATABASE_CA', ca);
  vi.stubEnv('PETROCK_API_BASE_URL', 'https://example.petrock.biz');
  vi.stubEnv('PETROCK_API_TOKEN', 'test-token');
  vi.stubEnv('GIFT_CARD_EVIDENCE_KEY_HEX', 'a'.repeat(64));
  const executions: string[][] = [];
  const sql = Object.assign(vi.fn(), {
    begin: async (callback: (tx: unknown) => Promise<unknown>) => {
      const queries: string[] = [];
      executions.push(queries);
      return callback(
        vi.fn(async (template: string[]) => {
          const query = template.join('?');
          queries.push(query.trim());
          if (query.includes('read_gift_card_worker_order')) {
            return [
              {
                id: orderId,
                product_id: '3633',
                amount_kobo: '650000',
                status: 'submitted',
                provider_order_id: 'supplier-1',
              },
            ];
          }
          if (query.includes('capture_gift_card_petrock_result'))
            return [{ ok: captureSucceeded }];
          return [];
        })
      );
    },
    end: vi.fn(),
  });
  postgres.mockReturnValue(sql);
  getOrder.mockResolvedValue({
    ok: true,
    data: {
      orderUuid: 'supplier-1',
      status: 'reject',
      replay: 'Order Rejected',
    },
  });

  const result = withWebhook
    ? reconcileGiftCardCallback(callback)
    : reconcileGiftCardPilotOrder(orderId);
  if (captureSucceeded) {
    await expect(result).resolves.toMatchObject({ status: 'captured' });
  } else {
    await expect(result).rejects.toThrow(
      'Fulfillment evidence was not persisted'
    );
  }
  expect(postgres).toHaveBeenCalledExactlyOnceWith(
    pooler,
    expect.objectContaining({
      ssl: { ca, rejectUnauthorized: true },
    })
  );
  expect(sql).not.toHaveBeenCalled();
  expect(executions).toHaveLength(2);
  expect(executions.map((queries) => queries.slice(0, 2))).toEqual([
    [
      'set local role gift_card_petrock_worker',
      "set local statement_timeout = '5s'",
    ],
    [
      'set local role gift_card_petrock_worker',
      "set local statement_timeout = '5s'",
    ],
  ]);
  expect(executions[0]?.[2]).toContain('read_gift_card_worker_order');
  expect(executions[1]?.[2]).toContain('capture_gift_card_petrock_result');
  expect(getOrder).toHaveBeenCalledExactlyOnceWith('supplier-1', {
    requireTerminalOrderUuid: true,
    allowLegacyGiftCardRejection: true,
    allowLegacyPlayStationSuccess: true,
  });
  expect(sql.end).toHaveBeenCalledOnce();
  if (withWebhook) {
    expect(sendRefundEmail).not.toHaveBeenCalled();
  } else {
    expect(sendRefundEmail).toHaveBeenCalledExactlyOnceWith(
      orderId,
      expect.objectContaining({ claimRefundEmail: expect.any(Function) })
    );
  }
});

it('dispatches the voucher from scheduled reconciliation after an earlier webhook fulfilled the order', async () => {
  const orderId = 'e7d31ac0-c996-4a22-a362-fc9ba7177731';
  const evidenceKey = 'a'.repeat(64);
  vi.stubEnv(
    'GIFT_CARD_WEBHOOK_DATABASE_URL',
    'postgres://w:fixture@pooler.example/db'
  );
  vi.stubEnv('GIFT_CARD_WEBHOOK_DATABASE_CA', '-----BEGIN CERTIFICATE-----');
  vi.stubEnv('PETROCK_API_BASE_URL', 'https://example.petrock.biz');
  vi.stubEnv('PETROCK_API_TOKEN', 'test-token');
  vi.stubEnv('GIFT_CARD_EVIDENCE_KEY_HEX', evidenceKey);
  const query = vi.fn(async (template: string[]) =>
    template.join('?').includes('read_gift_card_worker_order')
      ? [
          {
            id: orderId,
            product_id: '3633',
            amount_kobo: '650000',
            status: 'fulfilled',
            provider_order_id: 'supplier-1',
          },
        ]
      : []
  );
  postgres.mockReturnValue({
    begin: (run: (tx: typeof query) => unknown) => run(query),
    end: vi.fn(),
  });

  await expect(reconcileGiftCardPilotOrder(orderId)).resolves.toEqual({
    status: 'not_pollable',
  });

  expect(getOrder).not.toHaveBeenCalled();
  expect(sendVoucherEmail).toHaveBeenCalledExactlyOnceWith(
    orderId,
    expect.objectContaining({ claimVoucherEmail: expect.any(Function) }),
    evidenceKey
  );
});
