import type { AiChatProvider } from '@/env';
import type { AgenticChatTenant } from '@/lib/agentic/agentic-chat-tenant';
import { storefrontAgentUiContract } from '@/schemas/storefront-agent-ui-contract';
import { acceptsAgentUi } from './accepts-agent-ui';
import { withChatTenantHeader } from './chat-tenant';
import { tryFastCatalogChat } from './fast-catalog-flow';
import { formatFastCatalogText } from './fast-catalog-text';
import { negotiateChatAgentUiResponse } from './negotiate-chat-agent-ui-response';
import {
  createClientClosedRequestResponse,
  createStaticChatFallbackResponse,
} from './route-helpers';

export async function tryFastCatalogResponse(
  request: Request,
  messages: Array<{ role: 'user' | 'assistant' | 'system'; content: string }>,
  tenant: AgenticChatTenant,
  provider: AiChatProvider
): Promise<Response | null> {
  if (provider !== 'auto') return null;
  const reply = await tryFastCatalogChat({
    messages,
    signal: request.signal,
    tenant,
    cartCardsEnabled:
      request.headers.get(storefrontAgentUiContract.viewOnlyCartHeader) !== '1',
  });
  if (!reply) return null;
  if (request.signal.aborted)
    return withChatTenantHeader(
      createClientClosedRequestResponse(),
      tenant.merchantSlug
    );
  // Explicit discovery is handled by the orchestrator. An empty speculative
  // search here has no evidence that the shopper even asked for a listing.
  if (reply.catalogChecked && !reply.events.length && !reply.searchScope) {
    return withChatTenantHeader(
      await negotiateChatAgentUiResponse(
        request,
        createStaticChatFallbackResponse()
      ),
      tenant.merchantSlug
    );
  }
  return withChatTenantHeader(
    await negotiateChatAgentUiResponse(
      request,
      new Response(
        acceptsAgentUi(request)
          ? reply.text
          : formatFastCatalogText(
              reply,
              tenant.currencyCode,
              tenant.merchantSlug
            ),
        {
          headers: {
            'Content-Type': 'text/plain; charset=utf-8',
            ...(reply.unavailable
              ? { 'x-baci-chat-fallback': 'catalog_unavailable' }
              : {}),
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
