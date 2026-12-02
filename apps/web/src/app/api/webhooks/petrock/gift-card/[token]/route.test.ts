import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { POST } from './route';

const { reconcile } = vi.hoisted(() => ({ reconcile: vi.fn() }));
vi.mock('@/lib/gift-cards/petrock-reconciliation', () => ({
  reconcileGiftCardCallback: reconcile,
}));

const token = 'a'.repeat(64);
const feedback = {
  reference_id: 'e7d31ac0-c996-4a22-a362-fc9ba7177731',
  order_id: 'supplier-123',
  status: 'success',
  replay: 'untrusted-voucher',
};
const post = (body: unknown, pathToken = token) =>
  POST(
    new Request('https://example.test', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ token: pathToken }) }
  );

beforeEach(() => {
  vi.stubEnv('GIFT_CARD_PETROCK_CALLBACK_TOKEN', token);
  reconcile.mockReset();
});

afterEach(() => vi.unstubAllEnvs());

it.each([
  ['success', 'success'],
  ['rejected', 'reject'],
  ['reject', 'reject'],
])('acknowledges a verified %s with HTTP 200 and passes no callback replay', async (status, normalized) => {
  reconcile.mockResolvedValue({ status: 'captured' });
  const response = await post({ ...feedback, status });
  expect(response.status).toBe(200);
  expect(await response.text()).toBe('');
  expect(reconcile).toHaveBeenCalledExactlyOnceWith({
    orderId: feedback.reference_id,
    providerOrderId: feedback.order_id,
    status: normalized,
  });
});

it('rejects invalid tokens and payloads before any reconciliation', async () => {
  expect((await post(feedback, 'b'.repeat(64))).status).toBe(404);
  expect((await post({ ...feedback, reference_id: 'bad' })).status).toBe(400);
  expect(
    (await post({ ...feedback, replay: 'x'.repeat(100_000) })).status
  ).toBe(413);
  expect(reconcile).not.toHaveBeenCalled();
});

it('acknowledges duplicate or unbound orders and retries incomplete verification', async () => {
  reconcile
    .mockResolvedValueOnce({ status: 'not_pollable' })
    .mockResolvedValueOnce({ status: 'not_found' })
    .mockResolvedValueOnce({ status: 'pending' })
    .mockRejectedValueOnce(new Error('private settings'));
  expect((await post(feedback)).status).toBe(200);
  expect((await post(feedback)).status).toBe(200);
  expect((await post(feedback)).status).toBe(503);
  const failure = await post(feedback);
  expect(failure.status).toBe(503);
  expect(await failure.text()).toBe('');
});

it('accepts the entire persisted supplier order ID range', async () => {
  reconcile.mockResolvedValue({ status: 'captured' });
  const orderId = 'a'.repeat(128);
  expect((await post({ ...feedback, order_id: orderId })).status).toBe(200);
  expect((await post({ ...feedback, order_id: `${orderId}a` })).status).toBe(
    400
  );
  expect(reconcile).toHaveBeenCalledOnce();
});

it('warns about unmatched pilot callbacks and keeps duplicate acknowledgements quiet', async () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  try {
    reconcile
      .mockResolvedValueOnce({ status: 'not_found' })
      .mockResolvedValueOnce({ status: 'already_settled' });
    expect((await post(feedback)).status).toBe(200);
    expect((await post(feedback)).status).toBe(200);
    expect(warn).toHaveBeenCalledExactlyOnceWith(
      '[gift-card-petrock-callback] Unmatched pilot callback',
      'not_found'
    );
  } finally {
    warn.mockRestore();
  }
});

it('acknowledges a deterministic mismatch but retries an unavailable poll', async () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  try {
    reconcile
      .mockResolvedValueOnce({ status: 'review', reason: 'reference_mismatch' })
      .mockResolvedValueOnce({ status: 'review', reason: 'poll_unverified' });
    expect((await post(feedback)).status).toBe(200);
    expect((await post(feedback)).status).toBe(503);
    expect(warn).toHaveBeenCalledExactlyOnceWith(
      '[gift-card-petrock-callback] Settlement requires review',
      'reference_mismatch'
    );
  } finally {
    warn.mockRestore();
  }
});

it('asks for a retry on an interrupted request body and rejects malformed JSON', async () => {
  const context = { params: Promise.resolve({ token }) };
  const interrupted = {
    headers: new Headers(),
    body: new ReadableStream({
      start(controller) {
        controller.error(new Error('connection closed'));
      },
    }),
  } as Request;
  expect((await POST(interrupted, context)).status).toBe(503);
  expect(
    (
      await POST(
        new Request('https://test.example', { method: 'POST', body: '{' }),
        context
      )
    ).status
  ).toBe(400);
  expect(reconcile).not.toHaveBeenCalled();
});

it('keeps callbacks retryable when the submission outcome needs manual reconciliation', async () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  try {
    reconcile.mockResolvedValue({ status: 'submission_unknown' });
    expect((await post(feedback)).status).toBe(503);
    expect(warn).toHaveBeenCalledExactlyOnceWith(
      '[gift-card-petrock-callback] Submission needs reconciliation'
    );
  } finally {
    warn.mockRestore();
  }
});

it('logs a redacted reconciliation failure and retries without returning exception details', async () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  try {
    reconcile.mockRejectedValueOnce(
      new Error('provider details must stay private')
    );
    const response = await post(feedback);
    expect(response.status).toBe(503);
    expect(await response.text()).toBe('');
    expect(warn).toHaveBeenCalledExactlyOnceWith(
      '[gift-card-petrock-callback] Reconciliation failed'
    );
  } finally {
    warn.mockRestore();
  }
});

it('reports missing server configuration separately from retryable errors', async () => {
  const error = vi.spyOn(console, 'error').mockImplementation(() => {});
  try {
    reconcile.mockResolvedValueOnce({ status: 'configuration_unavailable' });
    const response = await post(feedback);
    expect(response.status).toBe(424);
    expect(await response.text()).toBe('');
    expect(error).toHaveBeenCalledExactlyOnceWith(
      '[gift-card-petrock-callback] Invalid configuration'
    );
  } finally {
    error.mockRestore();
  }
});

it('acknowledges a malformed authenticated status for supervised recovery', async () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  try {
    reconcile.mockResolvedValueOnce({
      status: 'review',
      reason: 'invalid_status_response',
    });
    expect((await post(feedback)).status).toBe(200);
    expect(warn).toHaveBeenCalledExactlyOnceWith(
      '[gift-card-petrock-callback] Settlement requires review',
      'invalid_status_response'
    );
  } finally {
    warn.mockRestore();
  }
});
