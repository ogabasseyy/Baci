import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  getMerchantAgentProviderChain,
  resolveMerchantAgentOpenAiProviderOptions,
} from './merchant-agent-provider-chain';

describe('merchant-agent-provider-chain', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('applies GPT-5/6 reasoningEffort=none options and omits it for non-reasoning models', () => {
    expect(
      resolveMerchantAgentOpenAiProviderOptions('gpt-6-luna').openai
    ).toMatchObject({
      store: false,
      reasoningEffort: 'none',
    });
    expect(
      resolveMerchantAgentOpenAiProviderOptions('gpt-4.1-mini').openai
    ).not.toHaveProperty('reasoningEffort');
  });

  it('orders primary and backup credentials per model and returns empty when no keys exist', () => {
    vi.stubEnv('OPENAI_API_KEY', '');
    vi.stubEnv('OPENAI_API_KEY_BACKUP', '');
    expect(getMerchantAgentProviderChain()).toEqual([]);

    vi.stubEnv('OPENAI_API_KEY', 'sk-primary-test');
    vi.stubEnv('OPENAI_API_KEY_BACKUP', 'sk-backup-test');
    vi.stubEnv('OPENAI_BASE_URL', '');
    vi.stubEnv('MERCHANT_AGENT_OPENAI_MODEL', 'gpt-6-luna');
    vi.stubEnv('MERCHANT_AGENT_OPENAI_FALLBACK_MODEL', 'gpt-6-sol');

    const chain = getMerchantAgentProviderChain();
    expect(chain.map((entry) => entry.name)).toEqual([
      'openai:gpt-6-luna',
      'openai-backup:gpt-6-luna',
      'openai:gpt-6-sol',
      'openai-backup:gpt-6-sol',
    ]);
  });
});
