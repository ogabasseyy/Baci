import {
  createOpenAI,
  type OpenAIResponsesProviderOptions,
} from '@ai-sdk/openai';
import type { LanguageModel } from 'ai';
import type { ChainProviderOptions } from '@/ai/text-provider-chain';
import {
  getMerchantAgentOpenAiFallbackModel,
  getMerchantAgentOpenAiModel,
} from '@/env';

export interface MerchantAgentProviderEntry {
  name: string;
  vendor: 'openai';
  modelName: string;
  model: LanguageModel;
  providerOptions?: ChainProviderOptions;
}

const DEFAULT_OPENAI_PRIMARY_MODEL = 'gpt-6-luna';
const DEFAULT_OPENAI_FALLBACK_MODEL = 'gpt-6-sol';
const MERCHANT_AGENT_PROMPT_CACHE_KEY = 'baci-merchant-agent-v1';

/**
 * Model-family-aware OpenAI Responses API options:
 * - GPT-5+ / GPT-6 models receive `reasoningEffort: 'none'` so tool calls
 *   and generative UI cards stream with sub-second first-token latency.
 * - Non-reasoning models (e.g. `gpt-4.1-mini`) omit `reasoningEffort` while
 *   keeping `store: false` and prompt caching enabled.
 */
export function resolveMerchantAgentOpenAiProviderOptions(
  modelName: string
): ChainProviderOptions {
  const normalized = modelName.trim().toLowerCase();
  const baseOptions: OpenAIResponsesProviderOptions = {
    store: false,
    promptCacheKey: MERCHANT_AGENT_PROMPT_CACHE_KEY,
  };
  if (normalized.startsWith('gpt-5') || normalized.startsWith('gpt-6')) {
    return {
      openai: {
        ...baseOptions,
        reasoningEffort: 'none',
        serviceTier: 'default',
      },
    };
  }
  return {
    openai: baseOptions,
  };
}

/**
 * OpenAI GPT-6 Responses API provider chain for the Merchant Agent:
 * 1. Primary OpenAI Responses (`MERCHANT_AGENT_OPENAI_MODEL || 'gpt-6-luna'`).
 * 2. Fallback OpenAI Responses (`MERCHANT_AGENT_OPENAI_FALLBACK_MODEL || 'gpt-6-sol'`).
 *
 * Requires `OPENAI_API_KEY`; intentionally does NOT fall back to Gemini.
 */
export function getMerchantAgentProviderChain(): MerchantAgentProviderEntry[] {
  const openAiApiKey = process.env.OPENAI_API_KEY?.trim();
  if (!openAiApiKey) {
    return [];
  }

  const openai = createOpenAI({
    apiKey: openAiApiKey,
  });

  const primaryModel =
    getMerchantAgentOpenAiModel() || DEFAULT_OPENAI_PRIMARY_MODEL;
  const fallbackModel =
    getMerchantAgentOpenAiFallbackModel() || DEFAULT_OPENAI_FALLBACK_MODEL;
  const models = [primaryModel, fallbackModel].filter(
    (modelName, index, list) =>
      modelName.length > 0 && list.indexOf(modelName) === index
  );

  return models.map((modelName) => ({
    name: `openai:${modelName}`,
    vendor: 'openai',
    modelName,
    model: openai.responses(modelName),
    providerOptions: resolveMerchantAgentOpenAiProviderOptions(modelName),
  }));
}
