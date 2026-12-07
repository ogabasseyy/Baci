import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  getMerchantAgentOpenAiFallbackModel,
  getMerchantAgentOpenAiModel,
  getMerchantAgentPilotMerchantIds,
  getMerchantAgentRpcSecret,
  isMerchantAgentPilotEnabled,
  isMerchantAgentPilotMerchantAllowed,
} from './env-config';

describe('merchant-agent env-config', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('enforces pilot flag and normalized allowlist matching', () => {
    vi.stubEnv('MERCHANT_AGENT_PILOT_ENABLED', 'false');
    vi.stubEnv('MERCHANT_AGENT_PILOT_MERCHANT_IDS', 'M-1, m-2');
    expect(isMerchantAgentPilotEnabled()).toBe(false);
    expect(isMerchantAgentPilotMerchantAllowed('m-1')).toBe(false);

    vi.stubEnv('MERCHANT_AGENT_PILOT_ENABLED', 'true');
    expect(isMerchantAgentPilotEnabled()).toBe(true);
    expect(Array.from(getMerchantAgentPilotMerchantIds())).toEqual([
      'm-1',
      'm-2',
    ]);
    expect(isMerchantAgentPilotMerchantAllowed(' M-1 ')).toBe(true);
    expect(isMerchantAgentPilotMerchantAllowed('m-3')).toBe(false);
  });

  it('enforces 32-char minimum on RPC secret and reads OpenAI model overrides', () => {
    vi.stubEnv('MERCHANT_AGENT_RPC_SECRET', 'short-secret');
    expect(getMerchantAgentRpcSecret()).toBeUndefined();

    const validSecret = 'a'.repeat(32);
    vi.stubEnv('MERCHANT_AGENT_RPC_SECRET', validSecret);
    expect(getMerchantAgentRpcSecret()).toBe(validSecret);

    vi.stubEnv('MERCHANT_AGENT_OPENAI_MODEL', 'gpt-6-luna');
    vi.stubEnv('MERCHANT_AGENT_OPENAI_FALLBACK_MODEL', 'gpt-6-sol');
    expect(getMerchantAgentOpenAiModel()).toBe('gpt-6-luna');
    expect(getMerchantAgentOpenAiFallbackModel()).toBe('gpt-6-sol');
  });
});
