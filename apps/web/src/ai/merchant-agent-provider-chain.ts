import {
  createOpenAI,
  type OpenAIResponsesProviderOptions,
} from '@ai-sdk/openai';
import type { LanguageModel } from 'ai';
import type { ChainProviderOptions } from '@/ai/text-provider-chain';
import { OPENAI_API_BASE_URL } from '@/app/api/chat/ogabassey-openai-failover-fetch';
import {
  getMerchantAgentOpenAiFallbackModel,
  getMerchantAgentOpenAiModel,
} from '@/lib/merchant-agent/env-config';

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
        forceReasoning: true,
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
 * Uses `OPENAI_API_KEY` with automatic failover to `OPENAI_API_KEY_BACKUP`;
 * intentionally does NOT fall back to Gemini.
 */
export function getMerchantAgentProviderChain(): MerchantAgentProviderEntry[] {
  const primaryKey = process.env.OPENAI_API_KEY?.trim();
  const backupKey = process.env.OPENAI_API_KEY_BACKUP?.trim();
  const baseURL = process.env.OPENAI_BASE_URL?.trim().replace(/\/$/, '');
  const canUseBackup =
    Boolean(backupKey) && (!baseURL || baseURL === OPENAI_API_BASE_URL);

  const credentials: Array<{
    label: string;
    client: ReturnType<typeof createOpenAI>;
  }> = [];

  if (primaryKey) {
    credentials.push({
      label: 'openai',
      client: createOpenAI({ apiKey: primaryKey }),
    });
  }
  if (canUseBackup && backupKey && backupKey !== primaryKey) {
    credentials.push({
      label: primaryKey ? 'openai-backup' : 'openai',
      client: createOpenAI({ apiKey: backupKey, baseURL: OPENAI_API_BASE_URL }),
    });
  }

  if (credentials.length === 0) {
    return [];
  }

  const primaryModel =
    getMerchantAgentOpenAiModel() || DEFAULT_OPENAI_PRIMARY_MODEL;
  const fallbackModel =
    getMerchantAgentOpenAiFallbackModel() || DEFAULT_OPENAI_FALLBACK_MODEL;
  const models = [primaryModel, fallbackModel].filter(
    (modelName, index, list) =>
      modelName.length > 0 && list.indexOf(modelName) === index
  );

  // Order: primary key primaryModel -> backup key primaryModel -> primary key fallbackModel -> backup key fallbackModel
  // so quota exhaustion on the primary key fails over immediately to the backup key on the primary model.
  const entries: MerchantAgentProviderEntry[] = [];
  for (const modelName of models) {
    for (const credential of credentials) {
      entries.push({
        name: `${credential.label}:${modelName}`,
        vendor: 'openai',
        modelName,
        model: credential.client.responses(modelName),
        providerOptions: resolveMerchantAgentOpenAiProviderOptions(modelName),
      });
    }
  }
  return entries;
}
