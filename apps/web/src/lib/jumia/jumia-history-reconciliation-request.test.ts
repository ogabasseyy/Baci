import { expect, it, vi } from 'vitest';
import { catalog, feed, id } from './jumia-create-settlement.test-fixtures';
import { response } from './jumia-history-catalog-reader.test-fixtures';
import { createJumiaHistoryReconciliationRequest } from './jumia-history-reconciliation-request';
import { reconciliationInfrastructure } from './jumia-history-reconciliation-request.test-fixtures';
import { sendJumiaSingleHttpsAttempt } from './jumia-single-https-attempt';

vi.mock('./jumia-single-https-attempt', () => ({
  sendJumiaSingleHttpsAttempt: vi.fn(),
}));

it('persists an authorized request and shares eight finite GET steps across the R4 feed and catalog', async () => {
  const infra = reconciliationInfrastructure();
  const source = infra.savedWork();
  const scope = {
    actorId: 'viewer',
    merchantId: source.scope.merchantId,
    batchId: source.batchId,
    refreshId: id(90),
    maxProviderGets: 8,
  } as const;
  const signal = new AbortController().signal;
  let pages = 0;
  const send = vi.mocked(sendJumiaSingleHttpsAttempt);
  send.mockReset();
  send.mockImplementation((url) => {
    const body = url.includes('/feeds/')
      ? feed(['COMPLETED', 'COMPLETED']).body
      : catalog({
          match: false,
          token: `continuation-${++pages}`,
          lastPage: false,
        }).body;
    return Promise.resolve(response(url, JSON.stringify(body)));
  });

  const request = createJumiaHistoryReconciliationRequest(infra);
  expect(await request.step(scope, signal)).toBe('held');
  expect(await request.request(scope, signal)).toMatchObject({
    status: 'requested',
  });
  expect(send).not.toHaveBeenCalled();
  const consumer = createJumiaHistoryReconciliationRequest(infra);
  for (let i = 0; i < 8; i++)
    expect(await consumer.step(scope, signal)).toBe('progressed');

  expect(await consumer.step(scope, signal)).toBe('held');
  expect(send).toHaveBeenCalledTimes(8);
  expect(send.mock.calls[0][0]).toBe(
    `https://vendor-api-staging.jumia.com/feeds/${source.feedId}`
  );
  expect(new URL(send.mock.calls[1][0]).searchParams.get('sellerSku')).toBe(
    source.items[0].sellerSku
  );
  expect(new URL(send.mock.calls[2][0]).searchParams.get('token')).toBe(
    'continuation-1'
  );
  expect(send.mock.calls.every(([, req]) => req.method === 'GET')).toBe(true);
  expect([...infra.rows.values()][0]).toMatchObject({
    remaining: 0,
    state: 'stopped',
  });
});

it('holds a request before any feed read if its independently resolved receipt no longer matches', async () => {
  const infra = reconciliationInfrastructure();
  const source = infra.savedWork();
  const intent = {
    actorId: 'viewer',
    merchantId: source.scope.merchantId,
    batchId: source.batchId,
    refreshId: id(90),
    maxProviderGets: 8,
  } as const;
  const signal = new AbortController().signal;
  const send = vi.mocked(sendJumiaSingleHttpsAttempt);
  send.mockReset();
  const pass = createJumiaHistoryReconciliationRequest(infra);
  expect(await pass.request(intent, signal)).not.toBeNull();
  infra.receipt.mockResolvedValueOnce({ ...infra.target, feedId: id(91) });
  expect(await pass.step(intent, signal)).toBe('held');
  expect(send).not.toHaveBeenCalled();
});
