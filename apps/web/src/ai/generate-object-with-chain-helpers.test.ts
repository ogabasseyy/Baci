import { describe, expect, it, vi } from 'vitest';
import {
  extractChainUsage,
  logPromptCacheUsage,
  raceWithAbort,
  readPromptCacheKey,
} from './generate-object-with-chain-helpers';

describe('generate-object-with-chain-helpers', () => {
  it('extracts prompt cache keys and token usage safely', () => {
    expect(
      readPromptCacheKey({ openai: { promptCacheKey: 'ekaette:v1' } })
    ).toBe('ekaette:v1');
    expect(
      readPromptCacheKey({ openai: { promptCacheKey: '' } })
    ).toBeUndefined();
    expect(extractChainUsage(null)).toBeUndefined();
    expect(
      extractChainUsage(
        {
          inputTokens: 1000,
          outputTokens: 100,
          inputTokenDetails: { cacheReadTokens: 800 },
        },
        2
      )
    ).toEqual({
      inputTokens: 1000,
      cachedInputTokens: 800,
      outputTokens: 100,
      steps: 2,
    });
  });

  it('logs ai_chain_usage only when promptCacheKey is present', () => {
    const infoSpy = vi.spyOn(console, 'info').mockImplementation(() => {});
    logPromptCacheUsage({
      providerName: 'openai:gpt-6-luna',
      providerOptions: undefined,
      usage: { inputTokens: 100, cachedInputTokens: 50 },
    });
    expect(infoSpy).not.toHaveBeenCalled();

    logPromptCacheUsage({
      providerName: 'openai:gpt-6-luna',
      providerOptions: { openai: { promptCacheKey: 'k1' } },
      usage: { inputTokens: 200, cachedInputTokens: 150, outputTokens: 20 },
    });
    expect(infoSpy).toHaveBeenCalledWith(
      'ai_chain_usage',
      JSON.stringify({
        provider: 'openai:gpt-6-luna',
        promptCacheKey: 'k1',
        inputTokens: 200,
        cachedInputTokens: 150,
        outputTokens: 20,
        cacheHitRate: 0.75,
      })
    );
    infoSpy.mockRestore();
  });

  it('rejects immediately when the abort signal fires during a pending promise', async () => {
    const controller = new AbortController();
    const pending = new Promise<string>(() => {});
    const raced = raceWithAbort(pending, controller.signal);
    controller.abort(new Error('deadline exceeded'));
    await expect(raced).rejects.toThrow('deadline exceeded');

    const resolved = await raceWithAbort(
      Promise.resolve('ok'),
      new AbortController().signal
    );
    expect(resolved).toBe('ok');
  });
});
