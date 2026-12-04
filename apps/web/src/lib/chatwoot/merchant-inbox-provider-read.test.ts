import { afterEach, describe, expect, it, vi } from 'vitest';
import { binding, stubFetch } from './merchant-inbox-client.test-support';
import { readMerchantInboxProvider } from './merchant-inbox-provider-read';

vi.mock('server-only', () => ({}));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('merchant inbox provider retry budget', () => {
  it('makes an authenticated GET and stops when the provider throttles it', async () => {
    const fetchMock = stubFetch(() => ({ status: 429, body: {} }));

    await expect(
      readMerchantInboxProvider(
        new URL('https://chat.example.test/conversations'),
        '/conversations',
        binding.apiAccessToken
      )
    ).resolves.toMatchObject({ ok: false, status: 429 });

    expect(fetchMock).toHaveBeenCalledOnce();
    expect(fetchMock.mock.calls[0]?.[1]).toMatchObject({
      method: 'GET',
      headers: {
        api_access_token: binding.apiAccessToken,
      },
    });
  });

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
      binding.apiAccessToken
    );
    await vi.advanceTimersByTimeAsync(elapsedMs);

    expect(await pending).toMatchObject({ ok: retried });
    expect(fetchMock).toHaveBeenCalledTimes(retried ? 2 : 1);
  });
});
