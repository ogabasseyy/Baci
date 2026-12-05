import type { AgenticChatTenant } from '@/lib/agentic/agentic-chat-tenant';
import { readShoppingStateHeader } from '@/lib/ekaette-shopping/read-shopping-state-header';
import { rechecksCurrentPhoneChoice } from '@/lib/ekaette-shopping/rechecks-current-phone-choice';
import { runPhoneShoppingTurn } from '@/lib/ekaette-shopping/run-phone-shopping-turn';
import { storefrontAgentUiContract } from '@/schemas/storefront-agent-ui-contract';
import { acceptsAgentUi } from './accepts-agent-ui';
import { withChatTenantHeader } from './chat-tenant';
import type { FastCatalogReply } from './fast-catalog-reply';
import { formatFastCatalogText } from './fast-catalog-text';
import { getOgabasseyShoppingHistory } from './get-ogabassey-shopping-history';
import { negotiateChatAgentUiResponse } from './negotiate-chat-agent-ui-response';
import { OGABASSEY_NEGOTIATION } from './ogabassey-model-providers';
import {
  createClientClosedRequestResponse,
  withTimeout,
} from './route-helpers';

export async function tryOgabasseyPhoneResponse(
  request: Request,
  messages: Parameters<typeof runPhoneShoppingTurn>[0]['messages'],
  tenant: AgenticChatTenant,
  remainingMs: number
): Promise<Response | null> {
  const latest = messages.at(-1)?.content ?? '';
  if (remainingMs <= 0 || OGABASSEY_NEGOTIATION.test(latest)) return null;

  const deadline = Math.min(remainingMs, 11_000);
  const signal = AbortSignal.any([
    request.signal,
    AbortSignal.timeout(deadline),
  ]);
  const prior = readShoppingStateHeader(
    request.headers.get('x-baci-shopping-state')
  );
  const turn = await withTimeout(
    runPhoneShoppingTurn({
      messages,
      tenant,
      deadlineMs: Date.now() + deadline,
      signal,
      prior,
      legacyFallback: true,
    }),
    deadline,
    'Phone catalog lookup timed out'
  ).catch((): { reply: FastCatalogReply; state: undefined } => ({
    reply: {
      events: [],
      text: 'I couldn’t check phone prices and stock right now. Please try again or open the product page.',
      catalogChecked: false,
    },
    state: undefined,
  }));
  if (request.signal.aborted)
    return withChatTenantHeader(
      createClientClosedRequestResponse(),
      tenant.merchantSlug
    );
  if (!turn) return null;
  const { reply } = turn;
  const retryState =
    prior &&
    reply.catalogChecked === false &&
    rechecksCurrentPhoneChoice(latest) &&
    getOgabasseyShoppingHistory(messages).length === messages.length
      ? prior
      : undefined;
  const state = turn.state ?? retryState;
  const rich = acceptsAgentUi(request);
  const text =
    reply.catalogChecked === false && !state
      ? 'I couldn’t check phone prices and stock right now. Please resend the phone model and any options you want, or open the product page.'
      : reply.text;

  const response = withChatTenantHeader(
    await negotiateChatAgentUiResponse(
      request,
      new Response(
        rich
          ? text
          : formatFastCatalogText({ ...reply, text }, tenant.currencyCode),
        {
          headers: {
            'Content-Type': 'text/plain; charset=utf-8',
            ...(reply.catalogChecked === undefined
              ? {}
              : {
                  'x-baci-chat-catalog': reply.catalogChecked
                    ? 'checked'
                    : 'unavailable',
                }),
          },
        }
      ),
      reply.events
    ),
    tenant.merchantSlug
  );
  if (rich && reply.verifiedSources?.length) {
    response.headers.set(
      storefrontAgentUiContract.verifiedSourcesHeader,
      JSON.stringify(reply.verifiedSources)
    );
  }
  if (state)
    response.headers.set(
      'x-baci-shopping-state',
      encodeURIComponent(JSON.stringify(state))
    );
  return response;
}
