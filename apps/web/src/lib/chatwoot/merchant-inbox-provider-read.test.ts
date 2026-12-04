import { afterEach, describe, expect, it, vi } from 'vitest';
import { stubFetch } from './merchant-inbox-client.test-support';
import { readMerchantInboxProvider } from './merchant-inbox-provider-read';

vi.mock('server-only', () => ({}));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('merchant inbox provider retry budget', () => {
  it.each([
    { elapsedMs: 7_999, retried: false },
    { elapsedMs: 7_500, retried: true },
  ])('retries only with a usable remaining budget after $elapsedMs ms', async ({
    elapsedMs,
    retried,
  }) => {
    vi.useFakeTimers();
    const fetchMock = stubFetch(() => ({ body: { recovered: true } }));
    fetchMock.mockImplementationOnce(
      () =>
        new Promise((_, reject) => {
          setTimeout(() => {
            reject(new DOMException('Upstream timed out', 'TimeoutError'));
          }, elapsedMs);
        })
    );

    const pending = readMerchantInboxProvider(
      new URL('https://chat.example.test/conversations'),
      '/conversations',
      {}
    );
    await vi.advanceTimersByTimeAsync(elapsedMs);

    expect(await pending).toMatchObject({ ok: retried });
    expect(fetchMock).toHaveBeenCalledTimes(retried ? 2 : 1);
  });
});
