import { afterEach, describe, expect, it, vi } from 'vitest';
import { getOgabasseyPreferredProviders } from '@/app/api/chat/ogabassey-model-providers';

describe('quiz hosted chain OpenAI ordering', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('skips OpenAI silently when OPENAI_API_KEY is unset', () => {
    vi.stubEnv('OPENAI_API_KEY', '');
    vi.stubEnv('OPENAI_API_KEY_BACKUP', '');
    expect(
      getOgabasseyPreferredProviders({ allowOpenAIBackup: false }).some(
        (provider) => provider.name.startsWith('openai:')
      )
    ).toBe(false);
  });

  it('places OpenAI first when the key is set', () => {
    vi.stubEnv('OPENAI_API_KEY', 'test-key');
    const names = getOgabasseyPreferredProviders({
      allowOpenAIBackup: false,
    }).map((provider) => provider.name);
    expect(names[0]).toMatch(/^openai:/);
  });
});
