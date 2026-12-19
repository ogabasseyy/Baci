import 'server-only';
import { createOpenAICompatible } from '@ai-sdk/openai-compatible';
import { getVercelOidcTokenSync } from '@vercel/oidc';
import { ACTIVE_TEXT_MODEL_NAME, activeTextModel } from '@/ai/provider';
import {
  classifyOgabasseyChatTurn,
  type OgabasseyChatTurn,
} from '@/app/api/chat/classify-ogabassey-chat-turn';
import { getOgabasseyPreferredProviders } from '@/app/api/chat/ogabassey-model-providers';
import type { ShoppingState } from '@/schemas/ekaette-shopping-state';
import { pendingContact } from './pending-contact';
import { publicShoppingScope } from './public-shopping-scope';

const recoveryModel = 'alibaba/qwen3.5-flash';

// Functions receive OIDC in Vercel's request context. Read it per call so
// warm instances never reuse another request's gateway credentials.
function qwenGatewayToken() {
  if (process.env.EKAETTE_PUBLIC_QWEN_RECOVERY !== 'true') return;
  try {
    return getVercelOidcTokenSync().trim();
  } catch {
    // A missing platform identity must leave Gemini available.
    return;
  }
}

// This chain is exclusively for filtered public shopping. Checkout,
// addresses, payment confirmation, account operations and voice use their own.
export function shoppingModels(
  messages: readonly OgabasseyChatTurn[],
  prior?: ShoppingState
) {
  const providers = getOgabasseyPreferredProviders();
  if (
    !publicShoppingScope(messages, prior) ||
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
  const token = qwenGatewayToken();
  if (token) {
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
    chain.push({
      name: `google:${ACTIVE_TEXT_MODEL_NAME}`,
      model: activeTextModel,
    });
  }
  return [...chain, ...providers.filter((p) => !p.name.startsWith('openai:'))];
}
