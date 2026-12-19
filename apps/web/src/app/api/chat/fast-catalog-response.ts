import type { AiChatProvider } from '@/env';
import type { AgenticChatTenant } from '@/lib/agentic/agentic-chat-tenant';
import { discoveryChoices } from '@/lib/ekaette-shopping/discovery-choices';
import { shoppingCheckpoint } from '@/lib/ekaette-shopping/shopping-checkpoint';
import { storefrontAgentUiContract } from '@/schemas/storefront-agent-ui-contract';
import { acceptsAgentUi } from './accepts-agent-ui';
import { withChatTenantHeader } from './chat-tenant';
import { tryFastCatalogChat } from './fast-catalog-flow';
import type { FastCatalogReply } from './fast-catalog-reply';
import { formatFastCatalogText } from './fast-catalog-text';
import { negotiateChatAgentUiResponse } from './negotiate-chat-agent-ui-response';
import { createClientClosedRequestResponse } from './route-helpers';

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
  return renderCatalogResponse(request, tenant, reply);
}

export async function renderCatalogResponse(
  request: Request,
  tenant: AgenticChatTenant,
  reply: FastCatalogReply,
  selection?: { checkpoint?: string }
) {
  if (request.signal.aborted)
    return withChatTenantHeader(
      createClientClosedRequestResponse(),
      tenant.merchantSlug
    );
  // Snapshot the same visible slots for direct search and recovery.
  // A selection already owns its original comparison order and budget.
  const choices = selection ? undefined : discoveryChoices(reply);
  const checkpoint =
    selection?.checkpoint ??
    (choices?.catalogue
      ? await shoppingCheckpoint(tenant.merchantId).write(choices, reply.text)
      : undefined);
  // A completed empty search is an answer. The storefront interprets
  // a static fallback as a request to start a human conversation.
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
            ...(checkpoint ? { 'x-baci-shopping-state': checkpoint } : {}),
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
