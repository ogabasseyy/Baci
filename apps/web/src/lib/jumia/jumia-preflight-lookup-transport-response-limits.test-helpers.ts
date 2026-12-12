import { describe, expect, it, vi } from 'vitest';
import type { PreflightLookupTransportTestFixture } from './jumia-preflight-lookup-transport.test-fixture';

export function registerResponseLimitCases({
  setup,
  finalPage,
  oneMiB,
  encoder,
  query,
  budget,
}: PreflightLookupTransportTestFixture) {
  describe('response resource limits', () => {
    const attempted = (reason: string) => ({
      kind: 'temporary-failure',
      phase: 'attempted',
      reason,
    });

    it('accepts a complete page at the decoded byte ceiling', async () => {
      const { send, getPage } = setup();
      const json = JSON.stringify(finalPage);
      const body = json.padEnd(oneMiB, ' ');
      send.mockResolvedValueOnce(new Response(body));
      await expect(getPage(query, budget())).resolves.toEqual({
        kind: 'success',
        body: finalPage,
      });
    });

    it.each([
      ['no Content-Length', undefined],
      [
        'gzip wire length',
        { 'content-length': '12', 'content-encoding': 'gzip' },
      ],
    ] as const)('cancels excess decoded chunks with %s', async (_caseName, headers) => {
      const { send, getPage } = setup();
      const json = JSON.stringify(finalPage);
      const queue = [
        encoder.encode(json.padEnd(oneMiB, ' ')),
        encoder.encode(' '),
      ];
      const cancel = vi.fn(() => new Promise<void>(() => undefined));
      const body = new ReadableStream<Uint8Array>(
        {
          pull(controller) {
            const chunk = queue.shift();
            if (chunk) controller.enqueue(chunk);
            else controller.close();
          },
          cancel,
        },
        { highWaterMark: 0 }
      );
      send.mockResolvedValueOnce(new Response(body, { headers }));
      await expect(getPage(query, budget())).resolves.toEqual(
        attempted('malformed')
      );
      expect(cancel).toHaveBeenCalledOnce();
      expect(body.locked).toBe(false);
    });

    it.each([
      'length',
      'status',
      'origin',
      'foreign error',
    ] as const)('cancels a rejected %s without reading the body', async (caseName) => {
      const { send, getPage } = setup();
      const cancel = vi.fn(() =>
        Promise.reject(new Error('synthetic cleanup failure'))
      );
      const pull = vi.fn(
        (controller: ReadableStreamDefaultController<Uint8Array>) => {
          controller.enqueue(encoder.encode(JSON.stringify(finalPage)));
          controller.close();
        }
      );
      const body = new ReadableStream({ pull, cancel }, { highWaterMark: 0 });
      const response = new Response(body, {
        status:
          caseName === 'status' || caseName === 'foreign error' ? 503 : 200,
        headers: caseName === 'length' ? { 'content-length': '1048577' } : {},
      });
      if (caseName === 'origin' || caseName === 'foreign error')
        Object.defineProperty(response, 'url', {
          value: 'https://example.test/catalog/products',
        });
      send.mockResolvedValueOnce(response);
      await expect(getPage(query, budget())).resolves.toEqual(
        caseName === 'status'
          ? { ...attempted('retryable-upstream'), retryDelaySeconds: 30 }
          : attempted(caseName === 'length' ? 'malformed' : 'upstream')
      );
      expect(pull).not.toHaveBeenCalled();
      expect(cancel).toHaveBeenCalledOnce();
    });

    it.each([
      'caller abort',
      'elapsed deadline',
    ])('cancels and unlocks a silent stream on %s', async (mode) => {
      vi.useFakeTimers({
        toFake: ['performance', 'setTimeout', 'clearTimeout'],
      });
      const { send, getPage } = setup();
      const caller = new AbortController();
      const cancel = vi.fn(() => new Promise<void>(() => undefined));
      let stream!: ReadableStreamDefaultController<Uint8Array>;
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          stream = controller;
        },
        cancel,
      });
      send.mockResolvedValueOnce(new Response(body));
      const settled = vi.fn();
      const result = getPage(query, {
        signal: caller.signal,
        deadline: performance.now() + 25,
      }).then(settled);
      try {
        await vi.advanceTimersByTimeAsync(0);
        if (mode === 'caller abort') caller.abort();
        await vi.advanceTimersByTimeAsync(mode === 'elapsed deadline' ? 26 : 0);
        expect(settled).toHaveBeenCalledExactlyOnceWith(attempted('deadline'));
        expect(cancel).toHaveBeenCalledOnce();
        expect(body.locked).toBe(false);
      } finally {
        if (!cancel.mock.calls.length) stream.close();
        await result;
        vi.useRealTimers();
      }
    });

    it('rejects invalid UTF-8 rather than accepting replacement characters', async () => {
      const { send, getPage } = setup();
      const prefix = encoder.encode(
        '{"products":[],"nextToken":null,"isLastPage":true,"extra":"'
      );
      const suffix = encoder.encode('"}');
      const bytes = new Uint8Array([...prefix, 0xff, ...suffix]);
      send.mockResolvedValueOnce(new Response(bytes));
      await expect(getPage(query, budget())).resolves.toEqual(
        attempted('malformed')
      );
    });

    it('bounds JSON structure before schema validation can amplify errors', async () => {
      const { send, getPage } = setup();
      send.mockResolvedValueOnce(
        Response.json({
          ...finalPage,
          extra: Array.from({ length: 8193 }, () => null),
        })
      );
      await expect(getPage(query, budget())).resolves.toEqual(
        attempted('malformed')
      );
    });
  });
}
