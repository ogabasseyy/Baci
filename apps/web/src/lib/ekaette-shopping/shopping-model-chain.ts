import 'server-only';
import { createGoogleGenerativeAI } from '@ai-sdk/google';
import { createOpenAICompatible } from '@ai-sdk/openai-compatible';
import {
  classifyOgabasseyChatTurn,
  type OgabasseyChatTurn,
} from '@/app/api/chat/classify-ogabassey-chat-turn';
import { getOgabasseyPreferredProviders } from '@/app/api/chat/ogabassey-model-providers';
import type { ShoppingState } from '@/schemas/ekaette-shopping-state';
import { pendingContact } from './pending-contact';
import {
  publicShoppingScope,
  safeShoppingState,
} from './public-shopping-scope';
import { shoppingProvider } from './shopping-provider';

export const shoppingFlash = 'gemini-3.1-flash-lite';
export const shoppingStandby = 'gemini-3.5-flash-lite';
export function shoppingGoogle(
  model: typeof shoppingFlash | typeof shoppingStandby
) {
  const google = createGoogleGenerativeAI({
    apiKey:
      process.env.GOOGLE_GENAI_API_KEY?.trim() ||
      process.env.GEMINI_API_KEY?.trim() ||
      process.env.GOOGLE_GENERATIVE_AI_API_KEY?.trim(),
  });
  return { name: `google:${model}`, model: google(model) };
}

const recoveryModel = 'alibaba/qwen3.5-flash';
// This chain is exclusively for filtered public shopping. Checkout,
// addresses, payment confirmation, account operations and voice use their own.
export function shoppingModels(
  messages: readonly OgabasseyChatTurn[],
  prior?: ShoppingState
) {
  const providers = getOgabasseyPreferredProviders();
  if (
    !(shoppingProvider.advice()
      ? safeShoppingState(prior)
      : publicShoppingScope(messages, prior)) ||
    pendingContact(messages) ||
    messages.some((turn) => {
      const scope = classifyOgabasseyChatTurn(turn);
      return (
        scope.collectsContact ||
        scope.currentPersonal ||
        scope.currentCommerce ||
        scope.isolatesShoppingHistory
      );
    })
  )
    return providers;
  const chain = providers.filter((p) => p.name.startsWith('openai:'));
  const token = process.env.VERCEL_OIDC_TOKEN?.trim();
  if (token && process.env.EKAETTE_PUBLIC_QWEN_RECOVERY === 'true') {
    const gateway = createOpenAICompatible({
      name: 'qwen',
      baseURL: 'https://ai-gateway.vercel.sh/v1',
      apiKey: token,
      // Constrain structured decisions without changing Sol or the standby.
      transformRequestBody: (body) => ({ ...body, temperature: 0 }),
    });
    chain.push({
      name: `qwen:${recoveryModel}`,
      model: gateway.chatModel(recoveryModel),
    });
  }
  if (
    process.env.GOOGLE_GENAI_API_KEY?.trim() ||
    process.env.GEMINI_API_KEY?.trim() ||
    process.env.GOOGLE_GENERATIVE_AI_API_KEY?.trim()
  ) {
    chain.push(shoppingGoogle(shoppingFlash));
  }
  return [...chain, ...providers.filter((p) => !p.name.startsWith('openai:'))];
}
