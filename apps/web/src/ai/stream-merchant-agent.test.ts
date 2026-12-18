import { APICallError, tool, type UIMessageChunk } from 'ai';
import { MockLanguageModelV3, simulateReadableStream } from 'ai/test';
import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import {
  getMerchantAgentProviderChain,
  type MerchantAgentProviderEntry,
  resolveMerchantAgentOpenAiProviderOptions,
} from '@/ai/merchant-agent-provider-chain';
import {
  createMerchantAgentStreamResponse,
  createMerchantAgentUIMessageStream,
} from '@/ai/stream-merchant-agent';

async function collectChunks(
  stream: ReadableStream<UIMessageChunk>
): Promise<UIMessageChunk[]> {
  const reader = stream.getReader();
  const chunks: UIMessageChunk[] = [];
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
  }
  return chunks;
}

const usage = {
  inputTokens: {
    total: 10,
    noCache: 10,
    cacheRead: 0,
    cacheWrite: 0,
  },
  outputTokens: {
    total: 5,
    text: 5,
    reasoning: 0,
  },
};

describe('OpenAI-only merchant agent provider chain', () => {
  it('selects Responses API options with reasoningEffort none for GPT-5/6 models and store false for GPT-4.1', () => {
    expect(resolveMerchantAgentOpenAiProviderOptions('gpt-5.4-mini')).toEqual({
      openai: {
        reasoningEffort: 'none',
        forceReasoning: true,
        store: false,
        serviceTier: 'default',
        promptCacheKey: 'baci-merchant-agent-v1',
      },
    });
    expect(resolveMerchantAgentOpenAiProviderOptions('gpt-6-luna')).toEqual({
      openai: {
        reasoningEffort: 'none',
        forceReasoning: true,
        store: false,
        serviceTier: 'default',
        promptCacheKey: 'baci-merchant-agent-v1',
      },
    });
    expect(resolveMerchantAgentOpenAiProviderOptions('gpt-4.1-mini')).toEqual({
      openai: {
        store: false,
        promptCacheKey: 'baci-merchant-agent-v1',
      },
    });
  });

  it('builds an OpenAI Responses API chain with backup key support and never falls back to Gemini', () => {
    vi.stubEnv('OPENAI_API_KEY', '');
    vi.stubEnv('OPENAI_API_KEY_BACKUP', '');
    vi.stubEnv('GOOGLE_GENAI_API_KEY', 'google-key-should-be-ignored');
    expect(getMerchantAgentProviderChain()).toEqual([]);

    vi.stubEnv('OPENAI_API_KEY_BACKUP', 'sk-backup-only');
    const backupChain = getMerchantAgentProviderChain();
    expect(backupChain.map((entry) => entry.name)).toEqual([
      'openai:gpt-6-luna',
      'openai:gpt-6-sol',
    ]);

    vi.stubEnv('OPENAI_API_KEY', 'sk-test-key');
    const dualChain = getMerchantAgentProviderChain();
    expect(dualChain.map((entry) => entry.name)).toEqual([
      'openai:gpt-6-luna',
      'openai-backup:gpt-6-luna',
      'openai:gpt-6-sol',
      'openai-backup:gpt-6-sol',
    ]);
    expect(dualChain.every((entry) => entry.vendor === 'openai')).toBe(true);
    expect(
      dualChain.every(
        (entry) =>
          typeof entry.model !== 'string' &&
          entry.model.provider === 'openai.responses'
      )
    ).toBe(true);

    vi.stubEnv('OPENAI_API_KEY_BACKUP', '');
    const primaryOnlyChain = getMerchantAgentProviderChain();
    expect(primaryOnlyChain.map((entry) => entry.name)).toEqual([
      'openai:gpt-6-luna',
      'openai:gpt-6-sol',
    ]);
    vi.unstubAllEnvs();
  });
});

describe('createMerchantAgentUIMessageStream failover (ai@6.0.205)', () => {
  it('fails over cleanly when primary emits retryable 429 error before meaningful output', async () => {
    const failingPrimary = new MockLanguageModelV3({
      doStream: async () => ({
        stream: simulateReadableStream({
          chunks: [
            {
              type: 'error',
              error: new APICallError({
                message: 'Quota exceeded (429)',
                url: 'https://api.example.test',
                requestBodyValues: {},
                statusCode: 429,
                isRetryable: true,
              }),
            },
          ],
        }),
      }),
    });

    const healthyFallback = new MockLanguageModelV3({
      doStream: async () => ({
        stream: simulateReadableStream({
          chunks: [
            { type: 'text-start', id: 'txt-1' },
            { type: 'text-delta', id: 'txt-1', delta: 'Recovered briefing' },
            { type: 'text-end', id: 'txt-1' },
            {
              type: 'finish',
              finishReason: { unified: 'stop', raw: 'stop' },
              usage,
            },
          ],
        }),
      }),
    });

    const providers: MerchantAgentProviderEntry[] = [
      {
        name: 'openai:gpt-6-luna',
        vendor: 'openai',
        modelName: 'gpt-6-luna',
        model: failingPrimary,
      },
      {
        name: 'openai:gpt-6-sol',
        vendor: 'openai',
        modelName: 'gpt-6-sol',
        model: healthyFallback,
      },
    ];

    const selected = vi.fn();
    const failed = vi.fn();

    const chunks = await collectChunks(
      createMerchantAgentUIMessageStream({
        providers,
        system: 'You are Baci.',
        messages: [{ role: 'user', content: 'Show briefing' }],
        tools: {},
        sideEffectStarted: () => false,
        onProviderSelected: selected,
        onProviderFailed: failed,
      })
    );

    expect(failed).toHaveBeenCalledTimes(1);
    expect(selected).toHaveBeenCalledWith('openai:gpt-6-sol');
    expect(chunks.filter((c) => c.type === 'start')).toHaveLength(1);
    expect(chunks.some((c) => c.type === 'error')).toBe(false);
    expect(
      chunks.some(
        (c) => c.type === 'text-delta' && c.delta === 'Recovered briefing'
      )
    ).toBe(true);
  });

  it('does NOT fail over after meaningful text output has already started', async () => {
    const midStreamFail = new MockLanguageModelV3({
      doStream: async () => ({
        stream: simulateReadableStream({
          chunks: [
            { type: 'text-start', id: 'txt-1' },
            { type: 'text-delta', id: 'txt-1', delta: 'Partial answer...' },
            {
              type: 'error',
              error: new APICallError({
                message: '503 upstream reset',
                url: 'https://api.example.test',
                requestBodyValues: {},
                statusCode: 503,
                isRetryable: true,
              }),
            },
          ],
        }),
      }),
    });

    const fallbackSpy = vi.fn();
    const fallbackModel = new MockLanguageModelV3({
      doStream: async () => {
        fallbackSpy();
        return { stream: simulateReadableStream({ chunks: [] }) };
      },
    });

    const chunks = await collectChunks(
      createMerchantAgentUIMessageStream({
        providers: [
          {
            name: 'openai:gpt-6-luna',
            vendor: 'openai',
            modelName: 'gpt-6-luna',
            model: midStreamFail,
          },
          {
            name: 'openai:gpt-6-sol',
            vendor: 'openai',
            modelName: 'gpt-6-sol',
            model: fallbackModel,
          },
        ],
        system: 'You are Baci.',
        messages: [{ role: 'user', content: 'Hi' }],
        tools: {},
        sideEffectStarted: () => false,
      })
    );

    expect(fallbackSpy).not.toHaveBeenCalled();
    expect(chunks.some((c) => c.type === 'error')).toBe(true);
    // Raw provider message is masked
    const errorChunk = chunks.find((c) => c.type === 'error');
    expect(
      errorChunk && 'errorText' in errorChunk ? errorChunk.errorText : ''
    ).not.toContain('503 upstream reset');
  });

  it('does NOT fail over once a side-effecting tool has started', async () => {
    let sideEffect = false;
    const primaryWithSideEffect = new MockLanguageModelV3({
      doStream: async () => ({
        stream: simulateReadableStream({
          chunks: [
            {
              type: 'tool-call',
              toolCallId: 'call-1',
              toolName: 'proposeOrderUpdate',
              input: JSON.stringify({ orderId: 'ord-1' }),
            },
            {
              type: 'error',
              error: new APICallError({
                message: '503 after tool',
                url: 'https://api.example.test',
                requestBodyValues: {},
                statusCode: 503,
                isRetryable: true,
              }),
            },
          ],
        }),
      }),
    });

    const fallbackSpy = vi.fn();
    const fallbackModel = new MockLanguageModelV3({
      doStream: async () => {
        fallbackSpy();
        return { stream: simulateReadableStream({ chunks: [] }) };
      },
    });

    await collectChunks(
      createMerchantAgentUIMessageStream({
        providers: [
          {
            name: 'openai:gpt-6-luna',
            vendor: 'openai',
            modelName: 'gpt-6-luna',
            model: primaryWithSideEffect,
          },
          {
            name: 'openai:gpt-6-sol',
            vendor: 'openai',
            modelName: 'gpt-6-sol',
            model: fallbackModel,
          },
        ],
        system: 'You are Baci.',
        messages: [{ role: 'user', content: 'Update order' }],
        tools: {
          proposeOrderUpdate: tool({
            description: 'Propose order update',
            inputSchema: z.object({ orderId: z.string() }),
            execute: async ({ orderId }) => {
              sideEffect = true;
              return { approvalId: 'app-1', orderId };
            },
          }),
        },
        sideEffectStarted: () => sideEffect,
      })
    );

    expect(sideEffect).toBe(true);
    expect(fallbackSpy).not.toHaveBeenCalled();
  });

  it('fails over to backup key when primary emits nested in-stream credit_balance_exhausted error before output', async () => {
    const exhaustedPrimary = new MockLanguageModelV3({
      doStream: async () => ({
        stream: simulateReadableStream({
          chunks: [
            {
              type: 'error',
              error: {
                type: 'error',
                error: {
                  type: 'insufficient_quota',
                  code: 'credit_balance_exhausted',
                  message: 'You have no credits remaining.',
                },
              },
            },
          ],
        }),
      }),
    });

    const healthyBackup = new MockLanguageModelV3({
      doStream: async () => ({
        stream: simulateReadableStream({
          chunks: [
            { type: 'text-start', id: 'txt-1' },
            {
              type: 'text-delta',
              id: 'txt-1',
              delta: 'Served by backup key',
            },
            { type: 'text-end', id: 'txt-1' },
            {
              type: 'finish',
              finishReason: { unified: 'stop', raw: 'stop' },
              usage,
            },
          ],
        }),
      }),
    });

    const selected = vi.fn();
    const failed = vi.fn();
    const chunks = await collectChunks(
      createMerchantAgentUIMessageStream({
        providers: [
          {
            name: 'openai:gpt-6-luna',
            vendor: 'openai',
            modelName: 'gpt-6-luna',
            model: exhaustedPrimary,
          },
          {
            name: 'openai-backup:gpt-6-luna',
            vendor: 'openai',
            modelName: 'gpt-6-luna',
            model: healthyBackup,
          },
        ],
        system: 'You are Baci.',
        messages: [{ role: 'user', content: 'Show orders' }],
        tools: {},
        sideEffectStarted: () => false,
        onProviderSelected: selected,
        onProviderFailed: failed,
      })
    );

    expect(failed).toHaveBeenCalledTimes(1);
    expect(selected).toHaveBeenCalledWith('openai-backup:gpt-6-luna');
    expect(chunks.some((c) => c.type === 'error')).toBe(false);
    expect(
      chunks.some(
        (c) => c.type === 'text-delta' && c.delta === 'Served by backup key'
      )
    ).toBe(true);
  });

  it('does NOT fail over to backup key or duplicate tool execution when credit_balance_exhausted occurs on step 2 after a tool call', async () => {
    let stepCalls = 0;
    const toolExecuteSpy = vi.fn(async ({ query }: { query: string }) => ({
      items: [{ name: query }],
    }));

    const primaryFailsAfterTool = new MockLanguageModelV3({
      doStream: async () => {
        stepCalls += 1;
        if (stepCalls === 1) {
          return {
            stream: simulateReadableStream({
              chunks: [
                {
                  type: 'tool-call',
                  toolCallId: 'call-read-1',
                  toolName: 'searchProducts',
                  input: JSON.stringify({ query: 'iPhone' }),
                },
                {
                  type: 'finish',
                  finishReason: { unified: 'tool-calls', raw: 'tool_calls' },
                  usage,
                },
              ],
            }),
          };
        }
        return {
          stream: simulateReadableStream({
            chunks: [
              {
                type: 'error',
                error: {
                  type: 'error',
                  error: {
                    type: 'insufficient_quota',
                    code: 'credit_balance_exhausted',
                    message: 'You have no credits remaining.',
                  },
                },
              },
            ],
          }),
        };
      },
    });

    const backupSpy = vi.fn();
    const backupModel = new MockLanguageModelV3({
      doStream: async () => {
        backupSpy();
        return { stream: simulateReadableStream({ chunks: [] }) };
      },
    });

    const chunks = await collectChunks(
      createMerchantAgentUIMessageStream({
        providers: [
          {
            name: 'openai:gpt-6-luna',
            vendor: 'openai',
            modelName: 'gpt-6-luna',
            model: primaryFailsAfterTool,
          },
          {
            name: 'openai-backup:gpt-6-luna',
            vendor: 'openai',
            modelName: 'gpt-6-luna',
            model: backupModel,
          },
        ],
        system: 'You are Baci.',
        messages: [{ role: 'user', content: 'Find iPhone stock' }],
        tools: {
          searchProducts: tool({
            description: 'Search products',
            inputSchema: z.object({ query: z.string() }),
            execute: toolExecuteSpy,
          }),
        },
        sideEffectStarted: () => false,
      })
    );

    expect(toolExecuteSpy).toHaveBeenCalledTimes(1);
    expect(backupSpy).not.toHaveBeenCalled();
    expect(chunks.some((c) => c.type === 'error')).toBe(true);
  });

  it('does NOT fail over on non-retryable 400 validation errors', async () => {
    const badRequestPrimary = new MockLanguageModelV3({
      doStream: async () => ({
        stream: simulateReadableStream({
          chunks: [
            {
              type: 'error',
              error: new APICallError({
                message: 'Invalid schema parameter',
                url: 'https://api.example.test',
                requestBodyValues: {},
                statusCode: 400,
                isRetryable: false,
              }),
            },
          ],
        }),
      }),
    });

    const fallbackSpy = vi.fn();
    const fallbackModel = new MockLanguageModelV3({
      doStream: async () => {
        fallbackSpy();
        return { stream: simulateReadableStream({ chunks: [] }) };
      },
    });

    const chunks = await collectChunks(
      createMerchantAgentUIMessageStream({
        providers: [
          {
            name: 'openai:gpt-6-luna',
            vendor: 'openai',
            modelName: 'gpt-6-luna',
            model: badRequestPrimary,
          },
          {
            name: 'openai:gpt-6-sol',
            vendor: 'openai',
            modelName: 'gpt-6-sol',
            model: fallbackModel,
          },
        ],
        system: 'You are Baci.',
        messages: [{ role: 'user', content: 'Hi' }],
        tools: {},
        sideEffectStarted: () => false,
      })
    );

    expect(fallbackSpy).not.toHaveBeenCalled();
    expect(chunks.some((c) => c.type === 'error')).toBe(true);
  });

  it('fails over cleanly when primary emits empty reasoning lifecycle chunks before a retryable error', async () => {
    const emptyReasoningPrimary = new MockLanguageModelV3({
      doStream: async () => ({
        stream: simulateReadableStream({
          chunks: [
            { type: 'reasoning-start', id: 'r-1' },
            { type: 'reasoning-delta', id: 'r-1', delta: '' },
            { type: 'reasoning-end', id: 'r-1' },
            {
              type: 'error',
              error: new APICallError({
                message: '503 overloaded',
                url: 'https://api.example.test',
                requestBodyValues: {},
                statusCode: 503,
                isRetryable: true,
              }),
            },
          ],
        }),
      }),
    });

    const healthyFallback = new MockLanguageModelV3({
      doStream: async () => ({
        stream: simulateReadableStream({
          chunks: [
            { type: 'text-start', id: 'txt-1' },
            { type: 'text-delta', id: 'txt-1', delta: 'Fallback answer' },
            { type: 'text-end', id: 'txt-1' },
            {
              type: 'finish',
              finishReason: { unified: 'stop', raw: 'stop' },
              usage,
            },
          ],
        }),
      }),
    });

    const selected = vi.fn();
    const chunks = await collectChunks(
      createMerchantAgentUIMessageStream({
        providers: [
          {
            name: 'openai:gpt-6-luna',
            vendor: 'openai',
            modelName: 'gpt-6-luna',
            model: emptyReasoningPrimary,
          },
          {
            name: 'openai:gpt-6-sol',
            vendor: 'openai',
            modelName: 'gpt-6-sol',
            model: healthyFallback,
          },
        ],
        system: 'You are Baci.',
        messages: [{ role: 'user', content: 'Hi' }],
        tools: {},
        sideEffectStarted: () => false,
        onProviderSelected: selected,
      })
    );

    expect(selected).toHaveBeenCalledWith('openai:gpt-6-sol');
    expect(chunks.some((c) => c.type === 'error')).toBe(false);
    expect(
      chunks.some(
        (c) => c.type === 'text-delta' && c.delta === 'Fallback answer'
      )
    ).toBe(true);
  });

  it('fails over when a stalled primary hits the per-attempt deadline before emitting output', async () => {
    const stalledPrimary = new MockLanguageModelV3({
      doStream: async ({ abortSignal }) => ({
        stream: new ReadableStream({
          start(controller) {
            abortSignal?.addEventListener('abort', () => {
              controller.error(
                abortSignal.reason ?? new Error('aborted by deadline')
              );
            });
          },
        }),
      }),
    });

    const healthyFallback = new MockLanguageModelV3({
      doStream: async () => ({
        stream: simulateReadableStream({
          chunks: [
            { type: 'text-start', id: 'txt-1' },
            { type: 'text-delta', id: 'txt-1', delta: 'Fast fallback' },
            { type: 'text-end', id: 'txt-1' },
            {
              type: 'finish',
              finishReason: { unified: 'stop', raw: 'stop' },
              usage,
            },
          ],
        }),
      }),
    });

    const selected = vi.fn();
    const chunks = await collectChunks(
      createMerchantAgentUIMessageStream({
        providers: [
          {
            name: 'openai:gpt-6-luna',
            vendor: 'openai',
            modelName: 'gpt-6-luna',
            model: stalledPrimary,
          },
          {
            name: 'openai:gpt-6-sol',
            vendor: 'openai',
            modelName: 'gpt-6-sol',
            model: healthyFallback,
          },
        ],
        system: 'You are Baci.',
        messages: [{ role: 'user', content: 'Hi' }],
        tools: {},
        attemptTimeoutMs: 40,
        sideEffectStarted: () => false,
        onProviderSelected: selected,
      })
    );

    expect(selected).toHaveBeenCalledWith('openai:gpt-6-sol');
    expect(chunks.some((c) => c.type === 'error')).toBe(false);
    expect(
      chunks.some((c) => c.type === 'text-delta' && c.delta === 'Fast fallback')
    ).toBe(true);
  });

  it('propagates consumer stream cancellation to the active provider attempt', async () => {
    let providerAborted = false;
    const streamingModel = new MockLanguageModelV3({
      doStream: async ({ abortSignal }) => ({
        stream: new ReadableStream({
          start(controller) {
            controller.enqueue({ type: 'text-start', id: 'txt-1' });
            controller.enqueue({
              type: 'text-delta',
              id: 'txt-1',
              delta: 'First chunk',
            });
            abortSignal?.addEventListener('abort', () => {
              providerAborted = true;
              controller.error(new Error('consumer cancelled'));
            });
          },
        }),
      }),
    });

    const stream = createMerchantAgentUIMessageStream({
      providers: [
        {
          name: 'openai:gpt-6-luna',
          vendor: 'openai',
          modelName: 'gpt-6-luna',
          model: streamingModel,
        },
      ],
      system: 'You are Baci.',
      messages: [{ role: 'user', content: 'Hi' }],
      tools: {},
      sideEffectStarted: () => false,
    });

    const reader = stream.getReader();
    // Read until meaningful output commits
    while (true) {
      const { value } = await reader.read();
      if (value?.type === 'text-delta') break;
    }

    await reader.cancel('client disconnected');
    expect(providerAborted).toBe(true);
  });

  it('pipes fenced json-render spec patches into data-spec SSE parts while preserving prose text', async () => {
    const specModel = new MockLanguageModelV3({
      doStream: async () => ({
        stream: simulateReadableStream({
          chunks: [
            { type: 'text-start', id: 'txt-1' },
            {
              type: 'text-delta',
              id: 'txt-1',
              delta:
                'Here is your order summary:\n```spec\n{"op":"add","path":"/root","value":"card"}\n{"op":"add","path":"/elements/card","value":{"type":"Card","props":{"title":"Orders"},"children":[]}}\n```\n',
            },
            { type: 'text-end', id: 'txt-1' },
            {
              type: 'finish',
              finishReason: { unified: 'stop', raw: undefined },
              usage,
            },
          ],
        }),
      }),
    });

    const response = createMerchantAgentStreamResponse({
      providers: [
        {
          name: 'openai:gpt-6-luna',
          vendor: 'openai',
          modelName: 'gpt-6-luna',
          model: specModel,
        },
      ],
      system: 'You are Baci.',
      messages: [{ role: 'user', content: 'Show my orders' }],
      tools: {},
      sideEffectStarted: () => false,
    });

    const sseBody = await response.text();
    const events = sseBody
      .split('\n')
      .filter((line) => line.startsWith('data: ') && line !== 'data: [DONE]')
      .map(
        (line) =>
          JSON.parse(line.slice('data: '.length)) as {
            type?: string;
            delta?: string;
            data?: { type?: string; patch?: { path?: string } };
          }
      );

    const prose = events
      .filter((e) => e.type === 'text-delta')
      .map((e) => e.delta ?? '')
      .join('');
    const specPaths = events
      .filter((e) => e.type === 'data-spec')
      .map((e) => e.data?.patch?.path);

    expect(prose).toContain('Here is your order summary:');
    expect(specPaths).toEqual(['/root', '/elements/card']);
  });
});
