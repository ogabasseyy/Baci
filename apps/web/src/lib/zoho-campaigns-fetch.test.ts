import { afterEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { ZohoCampaignsError } from '@/lib/zoho-campaigns-types';
import {
  formatZohoErrorMessage,
  isRetryableZohoError,
  retryZohoOperation,
  withZohoRequestTimeout,
} from './zoho-campaigns-fetch';

describe('zoho-campaigns-fetch', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  describe('formatZohoErrorMessage', () => {
    it('unwraps undici cause name, code, and message from TypeError fetch failed', () => {
      const cause = Object.assign(new Error('Connect Timeout Error'), {
        name: 'ConnectTimeoutError',
        code: 'UND_ERR_CONNECT_TIMEOUT',
      });
      const err = new TypeError('fetch failed', { cause });

      expect(formatZohoErrorMessage(err)).toBe(
        'fetch failed: ConnectTimeoutError [UND_ERR_CONNECT_TIMEOUT]: Connect Timeout Error'
      );
    });

    it('unwraps AggregateError nested socket errors', () => {
      const inner = Object.assign(
        new Error('connect ECONNREFUSED 127.0.0.1:443'),
        { code: 'ECONNREFUSED' }
      );
      const err = new TypeError('fetch failed', {
        cause: new AggregateError([inner], ''),
      });

      expect(formatZohoErrorMessage(err)).toBe(
        'fetch failed: AggregateError: connect ECONNREFUSED 127.0.0.1:443'
      );
    });

    it('includes error.code when not already present in the message', () => {
      const inner = Object.assign(new Error('socket hang up'), {
        code: 'ECONNRESET',
      });
      const err = new TypeError('fetch failed', { cause: inner });

      expect(formatZohoErrorMessage(err)).toBe(
        'fetch failed: [ECONNRESET]: socket hang up'
      );
    });

    it('preserves ZohoCampaignsError messages verbatim', () => {
      expect(
        formatZohoErrorMessage(
          new ZohoCampaignsError('Zoho Campaigns request timed out after 1ms', {
            code: 'TIMEOUT',
          })
        )
      ).toBe('Zoho Campaigns request timed out after 1ms');
    });

    it('formats TimeoutError DOMExceptions with their name', () => {
      const err = new DOMException('The operation timed out', 'TimeoutError');
      expect(formatZohoErrorMessage(err)).toBe(
        'TimeoutError: The operation timed out'
      );
    });
  });

  describe('withZohoRequestTimeout', () => {
    it('aborts hanging requests after timeoutMs with ZohoCampaignsError TIMEOUT', async () => {
      vi.useFakeTimers();
      const fetchImpl = vi.fn(
        (_input: RequestInfo | URL, init?: RequestInit) =>
          new Promise<Response>((_resolve, reject) => {
            init?.signal?.addEventListener('abort', () => {
              reject(new DOMException('Aborted', 'AbortError'));
            });
          })
      ) as unknown as typeof fetch;

      const timedFetch = withZohoRequestTimeout(fetchImpl, 50);
      const pending = timedFetch(
        'https://campaigns.zoho.com/api/v1.1/listsubscribe'
      );
      const assertion = expect(pending).rejects.toMatchObject({
        code: 'TIMEOUT',
        message: 'Zoho Campaigns request timed out after 50ms',
      });
      await vi.advanceTimersByTimeAsync(50);
      await assertion;
    });

    it('keeps timeout active until the response body finishes reading and propagates TIMEOUT', async () => {
      vi.useFakeTimers();
      const fetchImpl = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        text: () => new Promise<string>(() => {}),
      }) as unknown as typeof fetch;

      const timedFetch = withZohoRequestTimeout(fetchImpl, 50);
      const response = await timedFetch(
        'https://campaigns.zoho.com/api/v1.1/listsubscribe'
      );
      const bodyAssertion = expect(response.text()).rejects.toMatchObject({
        code: 'TIMEOUT',
        message: 'Zoho Campaigns request timed out after 50ms',
      });
      await vi.advanceTimersByTimeAsync(50);
      await bodyAssertion;
    });

    it('propagates upstream signal aborts without masking them as timeouts', async () => {
      const controller = new AbortController();
      controller.abort();
      const fetchImpl = vi
        .fn()
        .mockRejectedValue(new DOMException('Caller cancelled', 'AbortError'));

      const timedFetch = withZohoRequestTimeout(fetchImpl, 15_000);
      await expect(
        timedFetch('https://campaigns.zoho.com/api/v1.1/listsubscribe', {
          signal: controller.signal,
        })
      ).rejects.toThrow('Caller cancelled');
    });
  });

  describe('isRetryableZohoError & retryZohoOperation', () => {
    it('classifies transient vs permanent Zoho errors accurately', () => {
      expect(
        isRetryableZohoError(
          new ZohoCampaignsError('timeout', { code: 'TIMEOUT' })
        )
      ).toBe(true);
      expect(
        isRetryableZohoError(new ZohoCampaignsError('503', { statusCode: 503 }))
      ).toBe(true);
      expect(
        isRetryableZohoError(new ZohoCampaignsError('429', { statusCode: 429 }))
      ).toBe(true);
      expect(
        isRetryableZohoError(new DOMException('timed out', 'TimeoutError'))
      ).toBe(true);
      expect(isRetryableZohoError(new TypeError('fetch failed'))).toBe(true);

      expect(
        isRetryableZohoError(new ZohoCampaignsError('400', { statusCode: 400 }))
      ).toBe(false);
      expect(
        isRetryableZohoError(
          new ZohoCampaignsError('api err', { code: '2004' })
        )
      ).toBe(false);
      expect(
        isRetryableZohoError(new DOMException('aborted', 'AbortError'))
      ).toBe(false);

      const schemaError = z.object({ access_token: z.string() }).safeParse({});
      if (!schemaError.success) {
        expect(isRetryableZohoError(schemaError.error)).toBe(false);
      }
    });

    it('retries once on transient failure and succeeds', async () => {
      const operation = vi
        .fn()
        .mockRejectedValueOnce(new TypeError('fetch failed'))
        .mockResolvedValueOnce('ok');

      await expect(
        retryZohoOperation(operation, { maxRetries: 1, retryDelayMs: 0 })
      ).resolves.toBe('ok');
      expect(operation).toHaveBeenCalledTimes(2);
    });

    it('does not retry non-retryable 4xx ZohoCampaignsError', async () => {
      const operation = vi
        .fn()
        .mockRejectedValue(
          new ZohoCampaignsError('invalid_grant', { statusCode: 400 })
        );

      await expect(
        retryZohoOperation(operation, { maxRetries: 1, retryDelayMs: 0 })
      ).rejects.toThrow('invalid_grant');
      expect(operation).toHaveBeenCalledTimes(1);
    });
  });
});
