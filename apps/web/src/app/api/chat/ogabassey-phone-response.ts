import { handleSearchProducts } from '@/ai/chat-catalog-handlers';
import { researchEkaetteProductSpecs } from '@/ai/ekaette-product-research';
import type { AgenticChatTenant } from '@/lib/agentic/agentic-chat-tenant';
import { projectChatwootProductCard } from '@/lib/chatwoot/product-card-projection';
import { UUID_PATTERN } from '@/lib/chatwoot/product-card-uuid-pattern';
import { readStorefrontPdpCoreSnapshot } from '@/lib/storefront-pdp-core-snapshot';
import { createPublicClient } from '@/lib/supabase/public';
import { acceptsAgentUi } from './accepts-agent-ui';
import { withChatTenantHeader } from './chat-tenant';
import { formatFastCatalogText } from './fast-catalog-text';
import { negotiateChatAgentUiResponse } from './negotiate-chat-agent-ui-response';
import {
  OGABASSEY_NEGOTIATION,
  OGABASSEY_OPENAI_MODEL_ID,
} from './ogabassey-model-providers';
import { answerPhoneShopping } from './ogabassey-phone-shopping';
import {
  createClientClosedRequestResponse,
  withTimeout,
} from './route-helpers';

export async function tryOgabasseyPhoneResponse(
  request: Request,
  messages: Parameters<typeof answerPhoneShopping>[0]['messages'],
  tenant: AgenticChatTenant,
  remainingMs: number
): Promise<Response | null> {
  if (
    remainingMs <= 0 ||
    OGABASSEY_NEGOTIATION.test(messages.at(-1)?.content ?? '')
  )
    return null;

  const deadline = Math.min(remainingMs, 11_000);
  const signal = AbortSignal.any([
    request.signal,
    AbortSignal.timeout(deadline),
  ]);
  const reply = await withTimeout(
    answerPhoneShopping({
      messages,
      currency: tenant.currencyCode,
      search: async (query) =>
        (await handleSearchProducts({ query }, tenant, signal)).products,
      inspect: async (slug) => {
        if (signal.aborted) return null;
        const client = createPublicClient({
          clientInfo: 'baci-chat-phone-facts',
          signal: AbortSignal.any([signal, AbortSignal.timeout(3_500)]),
        });
        const snapshot = await readStorefrontPdpCoreSnapshot(client, {
          merchantId: tenant.merchantId,
          productSlug: slug,
        });
        if (snapshot.status !== 'found' || snapshot.value.kind !== 'product')
          return null;
        const result = projectChatwootProductCard({
          currency: tenant.currencyCode,
          merchantId: tenant.merchantId,
          product: snapshot.value.product,
          requestedSlug: slug,
          ...(UUID_PATTERN.test(slug) ? { allowIdRoute: true } : {}),
        });
        if (result.ok) return result.product;
        return result.code === 'unsupported_condition_offers'
          ? result.code
          : null;
      },
      research: (product, topic) =>
        researchEkaetteProductSpecs({
          model: OGABASSEY_OPENAI_MODEL_ID,
          product,
          topic,
          abortSignal: AbortSignal.any([signal, AbortSignal.timeout(6_000)]),
        }),
    }),
    deadline,
    'Phone catalog lookup timed out'
  ).catch(() => ({
    events: [],
    text: 'I couldn’t check phone prices and stock right now. Please try again or open the product page.',
    catalogChecked: false,
  }));
  if (request.signal.aborted)
    return withChatTenantHeader(
      createClientClosedRequestResponse(),
      tenant.merchantSlug
    );
  if (!reply) return null;

  return withChatTenantHeader(
    await negotiateChatAgentUiResponse(
      request,
      new Response(
        acceptsAgentUi(request)
          ? reply.text
          : formatFastCatalogText(reply, tenant.currencyCode),
        {
          headers: {
            'Content-Type': 'text/plain; charset=utf-8',
            ...(reply.catalogChecked
              ? { 'x-baci-chat-catalog': 'checked' }
              : {}),
          },
        }
      ),
      reply.events
    ),
    tenant.merchantSlug
  );
}
