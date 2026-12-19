import { tryOgabasseyPreferredResponse } from '@/app/api/chat/ogabassey-preferred-response';
import type { AiChatProvider } from '@/env';
import type { AgenticChatTenant } from '@/lib/agentic/agentic-chat-tenant';
import {
  privateAdvice,
  withAdvice,
} from '@/lib/ekaette-shopping/private-interpretation';
import { turnBoundary } from '@/lib/ekaette-shopping/public-shopping-scope';
import { turnReceipt } from '@/lib/ekaette-shopping/shopping-checkpoint';
import { shoppingBrief } from '@/lib/ekaette-shopping/shopping-evidence';
import { withChatTenantHeader } from './chat-tenant';
import type { OgabasseyChatTurn } from './classify-ogabassey-chat-turn';
import { createAdvisoryRecovery } from './create-advisory-recovery';
import { negotiateChatAgentUiResponse } from './negotiate-chat-agent-ui-response';
import { pendingMerchantLookup } from './recover-merchant-lookup';

export async function prepareChatTurn(
  req: Request,
  tenant: AgenticChatTenant,
  sanitizedMessages: OgabasseyChatTurn[],
  sessionId: string,
  chatProvider: AiChatProvider,
  remainingRouteMs: () => number
) {
  const recover = createAdvisoryRecovery(
    req,
    tenant,
    sessionId,
    remainingRouteMs
  );
  const lookup = pendingMerchantLookup(tenant, remainingRouteMs);
  const resumed = await lookup.resume(req, sanitizedMessages);
  if (resumed)
    return 'decision' in resumed ? await recover(resumed.decision) : resumed;
  const terminal = turnReceipt(tenant.merchantId, 'service');
  const previous = sanitizedMessages.at(-2);
  const current = sanitizedMessages.at(-1);
  const completed =
    current?.role === 'user' &&
    previous?.role === 'assistant' &&
    turnBoundary(sanitizedMessages) === 'workflow' &&
    (await terminal.verifies(
      req.headers.get('x-baci-shopping-state'),
      previous.content
    ));
  // A server-issued terminal notice ends this exchange. Every path,
  // including fallback and prefetch, starts from the same new turn.
  const exchange = completed ? [current] : sanitizedMessages;
  const boundary = turnBoundary(exchange);
  const privateOnly = boundary === 'private';
  const fastResponse = privateOnly
    ? null
    : await tryOgabasseyPreferredResponse(
        req,
        exchange,
        tenant,
        chatProvider,
        remainingRouteMs
      );
  if (fastResponse)
    return withChatTenantHeader(fastResponse, tenant.merchantSlug);
  const advice = await privateAdvice(tenant.merchantId, exchange, req.signal);
  if (advice?.action === 'handoff') {
    const handoff = new Response(
      'I’ll connect you with store support. Please keep private details out of chat.',
      {
        headers: {
          'Content-Type': 'text/plain; charset=utf-8',
          'Cache-Control': 'no-store',
          'x-baci-chat-fallback': 'handoff',
        },
      }
    );
    return withChatTenantHeader(
      await negotiateChatAgentUiResponse(req, handoff),
      tenant.merchantSlug
    );
  }
  // An outage must not switch a shopping request back to raw chat.
  const providerMessages = privateOnly ? [] : withAdvice(exchange, advice);
  // Construct this projection even on abstention and unknown categories.
  // A generic provider never inherits a primary provider's transcript.
  const latest = exchange.at(-1);
  const brief = shoppingBrief(
    latest?.role === 'user' &&
      boundary !== 'workflow' &&
      (!privateOnly || advice)
      ? latest.content
      : '',
    tenant.currencyCode,
    advice
  );
  return {
    providerMessages,
    privateOnly,
    boundary,
    previous,
    latest,
    advice,
    brief,
    lookup,
    terminal,
    recover,
  } as const;
}
