import { createOpenAI, type OpenAIProvider } from '@ai-sdk/openai';
import { createOpenAICompatible } from '@ai-sdk/openai-compatible';
import type { JSONValue } from 'ai';
import type {
  ChainProviderOptions,
  TextProvider,
} from '@/ai/text-provider-chain';
import { shoppingProvider } from '@/lib/ekaette-shopping/shopping-provider';
import {
  createOpenAIFailoverFetch,
  OPENAI_API_BASE_URL,
} from './ogabassey-openai-failover-fetch';

export const OGABASSEY_CHAT_MODEL_ID = 'gpt-6-sol';
export const OGABASSEY_OPENAI_MODEL_ID = 'gpt-6-luna';

export const OGABASSEY_NEGOTIATION =
  /\b(?:negotiat\w*|discount\w*|haggl\w*|(?:last|final)\s+price|(?:reduce|lower)\s+(?:the\s+|your\s+)?(?:price|cost)|bargain|deal)\b/i;

export const OGABASSEY_UNVERIFIED_MUTATION_ACTION =
  /\b(?:cancel(?:l)?ed|refunded|charged|shipped|delivered|arrived|paid)\b|\b(?:order|payment|purchase|transfer|account|transaction|receipt|checkout|cart)\b[^.!?\n]{0,80}\b(?:confirmed|processed|completed|successful|received|placed|created|generated|issued|ready|activated|settled|approved|sent)\b|\b(?:confirmed|processed|completed|placed|created|generated|issued|opened|sent)\b[^.!?\n]{0,80}\b(?:order|payment|purchase|transfer|account|transaction|receipt|checkout|cart)\b|\b(?:i|we)(?:['’](?:ve|ll)|\s+(?:have|will|just))?\s+(?:did|done|handled|completed|processed|created|issued|sent)\s+(?:it|that|this)\b/i;

export const OGABASSEY_UNVERIFIED_COMMERCE_ACTION = new RegExp(
  `${OGABASSEY_UNVERIFIED_MUTATION_ACTION.source}|\\b(?:we|i|our store)\\s+(?:sell|stock|carry|offer)\\b|\\b(?:we|i|our store)\\s+have\\s+(?!no\\b|not\\b|never\\b)`,
  'i'
);

export const OGABASSEY_UNVERIFIED_STORE_PURCHASE =
  /\b(?:buy|purchase|order|get)\b[^.!?\n]{0,100}\b(?:from|at)\s+(?:us|our\s+(?:store|shop))\b|\b(?:ready|available)\s+(?:to|for)\s+(?:buy|purchase|order|sale)\b/i;

export interface OgabasseyOpenAIOptionsInput {
  promptCacheKey?: string;
  maxToolCalls?: number;
}

/**
 * OpenAI Responses API provider options for the configured model.
 *
 * `@ai-sdk/openai` only recognizes `o1`/`o3`/`o4-mini`/`gpt-5*` prefixes as
 * reasoning models by default, so `forceReasoning: true` is required for
 * the model to forward `reasoning: { effort: 'none' }` on `/v1/responses`.
 */
export function buildOgabasseyOpenAIProviderOptions(
  options: OgabasseyOpenAIOptionsInput = {}
): Record<string, JSONValue> {
  return {
    reasoningEffort: 'none',
    forceReasoning: true,
    store: false,
    serviceTier: 'default',
    ...(options.promptCacheKey
      ? { promptCacheKey: options.promptCacheKey }
      : {}),
    ...(options.maxToolCalls != null
      ? { maxToolCalls: options.maxToolCalls }
      : {}),
  };
}

export const OGABASSEY_MODEL_PROVIDER_OPTIONS: ChainProviderOptions = {
  openai: buildOgabasseyOpenAIProviderOptions(),
  meta: {
    // muse-ember-1.0 defaults to reasoning_effort="max" and rejects "none" (HTTP 400);
    // "minimal" keeps latency and token budget bounded for customer chat.
    reasoningEffort: 'minimal',
  },
  deepseek: { thinking: { type: 'disabled' } },
};

export function buildOgabasseyModelProviderOptions(
  options: OgabasseyOpenAIOptionsInput = {}
): ChainProviderOptions {
  return {
    ...OGABASSEY_MODEL_PROVIDER_OPTIONS,
    openai: buildOgabasseyOpenAIProviderOptions(options),
  };
}

/**
 * OpenAI credentials for the storefront chat and Ekaette’s product research.
 * When apiKey is supplied, the provider uses that credential exclusively.
 */
export function createOgabasseyOpenAIProvider(
  apiKey?: string,
  { allowOpenAIBackup = true }: { allowOpenAIBackup?: boolean } = {}
): OpenAIProvider | null {
  const primaryKey = (apiKey ?? process.env.OPENAI_API_KEY)?.trim();
  const backupKey =
    allowOpenAIBackup && apiKey === undefined
      ? process.env.OPENAI_API_KEY_BACKUP?.trim()
      : undefined;

  if (!primaryKey) {
    const baseURL = process.env.OPENAI_BASE_URL?.trim().replace(/\/$/, '');
    return backupKey && (!baseURL || baseURL === OPENAI_API_BASE_URL)
      ? createOpenAI({ apiKey: backupKey, baseURL: OPENAI_API_BASE_URL })
      : null;
  }

  if (!backupKey || backupKey === primaryKey)
    return createOpenAI({ apiKey: primaryKey });
  return shoppingProvider.get(() =>
    createOpenAI({
      apiKey: primaryKey,
      fetch: createOpenAIFailoverFetch(backupKey),
    })
  );
}

export function getOgabasseyPreferredProviders(
  options: {
    purpose?: 'quiz';
    includeDeepSeek?: boolean;
    allowOpenAIBackup?: boolean;
  } = {}
): TextProvider[] {
  const providers: TextProvider[] = [];
  const modelId =
    options.purpose === 'quiz'
      ? OGABASSEY_OPENAI_MODEL_ID
      : OGABASSEY_CHAT_MODEL_ID;
  const openaiProvider = createOgabasseyOpenAIProvider(undefined, options);
  // Intentionally require Meta-scoped META_MODEL_API_KEY rather than Meta's
  // generic doc name (MODEL_API_KEY) so multi-provider deployments cannot
  // silently route an unrelated vendor's MODEL_API_KEY to https://api.meta.ai/v1.
  const metaKey = process.env.META_MODEL_API_KEY?.trim();
  const deepseekKey = process.env.DEEPSEEK_API_KEY?.trim();

  if (openaiProvider) {
    providers.push({
      name: `openai:${modelId}`,
      model: openaiProvider.responses(modelId),
    });
  }

  if (metaKey) {
    providers.push({
      name: 'meta:muse-ember-1.0',
      model: createOpenAICompatible({
        name: 'meta',
        baseURL: 'https://api.meta.ai/v1',
        apiKey: metaKey,
      }).chatModel('muse-ember-1.0'),
    });
  }

  if (options.includeDeepSeek && deepseekKey) {
    providers.push({
      name: 'deepseek:deepseek-flash',
      model: createOpenAICompatible({
        name: 'deepseek',
        baseURL: 'https://api.deepseek.com',
        apiKey: deepseekKey,
      }).chatModel('deepseek-flash'),
    });
  }

  return providers;
}

export function resolveChainPerProviderTimeoutMs(
  overallTimeoutMs: number,
  providerCount: number,
  maxPerProviderTimeoutMs = 6_000
): number {
  if (overallTimeoutMs <= 0) return 0;
  const count = Math.max(1, providerCount);
  const share = Math.max(1_000, Math.floor(overallTimeoutMs / count));
  return Math.min(overallTimeoutMs, maxPerProviderTimeoutMs, share);
}
