import type { UIMessageChunk, UIMessageStreamWriter } from 'ai';
import { describe, expect, it, vi } from 'vitest';

const { streamTextMock } = vi.hoisted(() => ({
  streamTextMock: vi.fn(),
}));

vi.mock('ai', async (importOriginal) => {
  const actual = (await importOriginal()) as Record<string, unknown>;
  return { ...actual, streamText: streamTextMock };
});

import { runMerchantAgentProviderAttempt } from './stream-merchant-agent-attempt';

function makeWriter() {
  const chunks: UIMessageChunk[] = [];
  const writer = {
    write: (chunk: UIMessageChunk) => chunks.push(chunk),
    merge: vi.fn(),
    onError: undefined,
  } as unknown as UIMessageStreamWriter;
  return { chunks, writer };
}

describe('runMerchantAgentProviderAttempt', () => {
  it('returns failover when a retryable error arrives before meaningful output and no side effect started', async () => {
    streamTextMock.mockReturnValueOnce({
      toUIMessageStream: () =>
        new ReadableStream<UIMessageChunk>({
          start(controller) {
            controller.enqueue({ type: 'start-step' });
            controller.enqueue({
              type: 'error',
              errorText: '429 Too Many Requests',
            });
            controller.close();
          },
        }),
    });

    const { chunks, writer } = makeWriter();
    const emitStartOnce = vi.fn();
    const onProviderFailed = vi.fn();
    const outcome = await runMerchantAgentProviderAttempt({
      provider: {
        name: 'primary',
        vendor: 'openai',
        modelName: 'gpt-4o-mini',
        model: {} as never,
      },
      nextProviderName: 'backup',
      hasNextProvider: true,
      system: 'sys',
      messages: [],
      tools: {},
      maxSteps: 2,
      attemptTimeoutMs: 5_000,
      effectiveAbortSignal: new AbortController().signal,
      writer,
      emitStartOnce,
      sideEffectStarted: () => false,
      onProviderFailed,
    });

    expect(outcome).toBe('failover');
    expect(emitStartOnce).not.toHaveBeenCalled();
    expect(chunks).toHaveLength(0);
    expect(onProviderFailed).toHaveBeenCalledTimes(1);
  });

  it('commits framing + delta chunks and returns done on success', async () => {
    streamTextMock.mockReturnValueOnce({
      toUIMessageStream: () =>
        new ReadableStream<UIMessageChunk>({
          start(controller) {
            controller.enqueue({ type: 'start-step' });
            controller.enqueue({ type: 'text-delta', id: 't1', delta: 'Hi' });
            controller.close();
          },
        }),
    });

    const { chunks, writer } = makeWriter();
    const emitStartOnce = vi.fn();
    const onProviderSelected = vi.fn();
    const outcome = await runMerchantAgentProviderAttempt({
      provider: {
        name: 'primary',
        vendor: 'openai',
        modelName: 'gpt-4o-mini',
        model: {} as never,
      },
      hasNextProvider: false,
      system: 'sys',
      messages: [],
      tools: {},
      maxSteps: 2,
      attemptTimeoutMs: 5_000,
      effectiveAbortSignal: new AbortController().signal,
      writer,
      emitStartOnce,
      sideEffectStarted: () => false,
      onProviderSelected,
    });

    expect(outcome).toBe('done');
    expect(emitStartOnce).toHaveBeenCalledTimes(1);
    expect(onProviderSelected).toHaveBeenCalledWith('primary');
    expect(chunks.map((c) => c.type)).toEqual(['start-step', 'text-delta']);
  });
});
