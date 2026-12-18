import { createOpenAI } from '@ai-sdk/openai';
import { getRedis } from '@/lib/redis';
import { builderAiPlanOutputBudget } from './builder-ai-plan-output-budget';
import { BUILDER_AI_OPENAI_MODEL } from './builder-ai-provider-catalog';
import {
  type BuilderAiProviderMaterialization,
  materializeBuilderAiProviderChain,
} from './materialize-builder-ai-provider-chain';

// All instances reserve before dispatch. Keep the reservation on timeout because
// the upstream request may already have incurred its full cost.
const reserve = `
local used = tonumber(redis.call('GET', KEYS[1]) or '0')
local next_total = used + tonumber(ARGV[1])
if next_total > tonumber(ARGV[2]) then return 0 end
redis.call('SET', KEYS[1], next_total, 'EX', 3456000)
return 1
`;

function limitedTransport(
  monthlyMicros: number,
  backup?: string
): typeof fetch {
  return async (url, init) => {
    if (
      url !== 'https://api.openai.com/v1/chat/completions' ||
      typeof init?.body !== 'string'
    )
      throw Error('Invalid Copilot transport');
    const body = JSON.parse(init.body);
    const maxTokens = builderAiPlanOutputBudget.maxOutputTokens;
    if (
      body.model !== BUILDER_AI_OPENAI_MODEL ||
      body.max_completion_tokens !== maxTokens ||
      body.tools ||
      body.n ||
      body.service_tier
    ) {
      throw Error('Invalid Copilot generation limits');
    }
    // Text only. Reserve $1/M input bytes plus framing and $5/M output
    // tokens, rounded above the model's $0.75/M and $4.50/M standard rates.
    const micros = Buffer.byteLength(init.body) + 1024 + 5 * maxTokens;
    const redis = getRedis();
    if (!redis) throw Error('Copilot accounting unavailable');
    const period = new Date().toISOString().slice(0, 7);
    const allowed = await redis.eval(
      reserve,
      [`baci:copilot:usd:${period}`],
      [micros, monthlyMicros]
    );
    if (allowed !== 1)
      return Response.json(
        {
          error: {
            message: 'Copilot quota reached',
            type: 'insufficient_quota',
            code: 'insufficient_quota',
          },
        },
        { status: 429 }
      );
    const response = await fetch(url, { ...init, redirect: 'error' });
    if (
      !backup ||
      init.signal?.aborted ||
      (response.status !== 401 && response.status !== 429)
    )
      return response;
    await response.body?.cancel().catch(() => undefined);
    const headers = new Headers(init.headers);
    headers.set('authorization', `Bearer ${backup}`);
    // Re-enter accounting without another fallback. A local quota refusal never reaches this branch.
    return limitedTransport(monthlyMicros)(url, { ...init, headers });
  };
}

export function copilotProviders(): BuilderAiProviderMaterialization {
  const cents = process.env.BACI_COPILOT_MONTHLY_CENTS;
  if (cents === undefined) return materializeBuilderAiProviderChain();
  const backup = process.env.OPENAI_API_KEY_BACKUP?.trim();
  const apiKey = process.env.OPENAI_API_KEY?.trim() || backup;
  if (!apiKey || !/^[1-9][0-9]{0,7}$/.test(cents)) {
    return { code: 'ai_provider_unavailable', providers: [] };
  }
  const client = createOpenAI({
    apiKey,
    baseURL: 'https://api.openai.com/v1',
    fetch: limitedTransport(
      Math.min(Number(cents), 1000) * 10_000,
      backup !== apiKey ? backup : undefined
    ),
  });
  return {
    providers: [
      {
        model: client.chat(BUILDER_AI_OPENAI_MODEL),
        name: `openai:${BUILDER_AI_OPENAI_MODEL}`,
      },
    ],
  };
}
