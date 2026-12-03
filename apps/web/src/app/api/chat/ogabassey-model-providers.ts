import { createOpenAI, type OpenAIProvider } from '@ai-sdk/openai';
import { createOpenAICompatible } from '@ai-sdk/openai-compatible';
import type { JSONValue } from 'ai';
import type {
  ChainProviderOptions,
  TextProvider,
} from '@/ai/text-provider-chain';
import { logger } from '@/lib/logger';

export const OGABASSEY_OPENAI_MODEL_ID = 'gpt-6-luna';

const OPENAI_API_BASE_URL = 'https://api.openai.com/v1';
const OPENAI_FAILOVER_STATUSES = new Set([401, 408, 429]);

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
 * OpenAI Responses API provider options for `gpt-6-luna`.
 *
 * `@ai-sdk/openai` only recognizes `o1`/`o3`/`o4-mini`/`gpt-5*` prefixes as
 * reasoning models by default, so `forceReasoning: true` is required for
 * `gpt-6-luna` to forward `reasoning: { effort: 'none' }` on `/v1/responses`.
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

export function createOpenAIFailoverFetch(backupKey: string): typeof fetch {
  // Provider instances are created per operation. Stay on the working key
  // for subsequent Responses tool steps without changing other chat turns.
  let useBackup = false;

  return async (input, init) => {
    const request = input instanceof Request ? input : null;
    const url = request?.url ?? String(input);
    // Keep the backup credential on the official API.
    if (!url.startsWith(`${OPENAI_API_BASE_URL}/`)) return fetch(input, init);

    const sendWithBackup = (target: RequestInfo | URL) => {
      const headers = new Headers(init?.headers ?? request?.headers);
      headers.set('Authorization', `Bearer ${backupKey}`);
      return fetch(target, { ...init, headers });
    };
    if (useBackup) return sendWithBackup(input);

    if (
      init?.body instanceof ReadableStream ||
      request?.bodyUsed ||
      request?.body?.locked
    ) {
      return fetch(input, init);
    }

    const signal = init?.signal === undefined ? request?.signal : init.signal;
    const retryRequest =
      request?.body && init?.body == null ? request.clone() : null;
    try {
      const response = await fetch(input, init).catch((error: unknown) => {
        // Fetch reports transport failures as TypeError. Other exceptions
        // leave the existing provider error handling in charge.
        if (!(error instanceof TypeError)) throw error;
        return null;
      });
      if (
        response &&
        (signal?.aborted ||
          (!OPENAI_FAILOVER_STATUSES.has(response.status) &&
            response.status < 500))
      ) {
        return response;
      }
      signal?.throwIfAborted();

      // Retry once within the original deadline before the SDK consumes the error.
      void response?.body?.cancel().catch(() => undefined);
      const primaryDetails = {
        event: 'ogabassey_openai_key_failover',
        ...(response
          ? { primaryStatus: response.status }
          : { primaryFailure: 'transport' }),
      };
      const backupResponse = await sendWithBackup(retryRequest ?? input).catch(
        (error: unknown) => {
          logger.warn({
            ...primaryDetails,
            message: 'OpenAI backup request ended before an HTTP response',
            backupFailure: signal?.aborted ? 'aborted' : 'transport',
          });
          throw error;
        }
      );
      const details = {
        ...primaryDetails,
        backupStatus: backupResponse.status,
      };
      if (backupResponse.ok) {
        useBackup = true;
        logger.info({ ...details, message: 'OpenAI backup key accepted' });
      } else {
        logger.warn({ ...details, message: 'OpenAI backup request failed' });
      }
      return backupResponse;
    } finally {
      if (retryRequest && !retryRequest.bodyUsed) {
        void retryRequest.body?.cancel().catch(() => undefined);
      }
    }
  };
}

/** OpenAI credentials for the storefront chat and Ekaette’s product research. */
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

  return createOpenAI({
    apiKey: primaryKey,
    ...(backupKey && backupKey !== primaryKey
      ? { fetch: createOpenAIFailoverFetch(backupKey) }
      : {}),
  });
}

export function getOgabasseyPreferredProviders(
  options: { includeDeepSeek?: boolean; allowOpenAIBackup?: boolean } = {}
): TextProvider[] {
  const providers: TextProvider[] = [];
  const openaiProvider = createOgabasseyOpenAIProvider(undefined, options);
  // Intentionally require Meta-scoped META_MODEL_API_KEY rather than Meta's
  // generic doc name (MODEL_API_KEY) so multi-provider deployments cannot
  // silently route an unrelated vendor's MODEL_API_KEY to https://api.meta.ai/v1.
  const metaKey = process.env.META_MODEL_API_KEY?.trim();
  const deepseekKey = process.env.DEEPSEEK_API_KEY?.trim();

  if (openaiProvider) {
    providers.push({
      name: `openai:${OGABASSEY_OPENAI_MODEL_ID}`,
      model: openaiProvider.responses(OGABASSEY_OPENAI_MODEL_ID),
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
