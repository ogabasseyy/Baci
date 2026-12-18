import { beforeEach, describe, expect, it, vi } from 'vitest';

const getChainMock = vi.fn();
const streamTextMock = vi.fn();

vi.mock('@/ai/merchant-agent-provider-chain', () => ({
  getMerchantAgentProviderChain: () => getChainMock(),
}));

vi.mock('ai', () => ({
  stepCountIs: vi.fn((n: number) => n),
  streamText: (...args: unknown[]) => streamTextMock(...args),
  tool: (def: unknown) => def,
}));

import { runMerchantAgentProviderSmoke } from './smoke-merchant-agent-providers';

describe('runMerchantAgentProviderSmoke', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.exitCode = undefined;
  });

  it('skips cleanly when no providers are configured', async () => {
    getChainMock.mockReturnValue([]);

    const passed = await runMerchantAgentProviderSmoke();

    expect(passed).toBe(true);
    expect(streamTextMock).not.toHaveBeenCalled();
  });

  it('returns true when a provider executes pingTool with echo="ok"', async () => {
    getChainMock.mockReturnValue([
      { name: 'openai-primary', model: 'gpt-5-mini', providerOptions: {} },
    ]);
    streamTextMock.mockImplementation(
      (opts: {
        tools: {
          pingTool: { execute: (input: { echo: string }) => Promise<unknown> };
        };
      }) => ({
        textStream: (async function* () {
          await opts.tools.pingTool.execute({ echo: 'ok' });
          yield 'pong';
        })(),
      })
    );

    const passed = await runMerchantAgentProviderSmoke();

    expect(passed).toBe(true);
    expect(process.exitCode).toBeUndefined();
  });
});
