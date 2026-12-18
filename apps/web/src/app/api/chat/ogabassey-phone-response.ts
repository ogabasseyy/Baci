import type { AgenticChatTenant } from '@/lib/agentic/agentic-chat-tenant';
import { orchestrateEkaetteTurn } from '@/lib/ekaette-shopping/orchestrate-ekaette-turn';
import type {
  orchestrateShoppingTurn,
  ServiceIntent,
} from '@/lib/ekaette-shopping/orchestrate-shopping-turn';
import { readShoppingStateHeader } from '@/lib/ekaette-shopping/read-shopping-state-header';
import { rechecksCurrentPhoneChoice } from '@/lib/ekaette-shopping/rechecks-current-phone-choice';
import { checkpointSchema } from '@/schemas/ekaette-shopping-state';
import { storefrontAgentUiContract } from '@/schemas/storefront-agent-ui-contract';
import { acceptsAgentUi } from './accepts-agent-ui';
import { withChatTenantHeader } from './chat-tenant';
import type { FastCatalogReply } from './fast-catalog-reply';
import { formatFastCatalogText } from './fast-catalog-text';
import { getOgabasseyShoppingHistory } from './get-ogabassey-shopping-history';
import { negotiateChatAgentUiResponse } from './negotiate-chat-agent-ui-response';
import {
  createClientClosedRequestResponse,
  withTimeout,
} from './route-helpers';

export async function tryOgabasseyPhoneResponse(
  request: Request,
  messages: Parameters<typeof orchestrateShoppingTurn>[0]['messages'],
  tenant: AgenticChatTenant,
  remainingMs: number,
  onDecision?: Parameters<typeof orchestrateShoppingTurn>[0]['onDecision']
): Promise<Response | null> {
  const latest = messages.at(-1)?.content ?? '';
  if (remainingMs <= 0) return null;

  const deadline = Math.min(remainingMs, 11_000);
  const signal = AbortSignal.any([
    request.signal,
    AbortSignal.timeout(deadline),
  ]);
  const header = request.headers.get('x-baci-shopping-state');
  const checkpoint = checkpointSchema.safeParse(header).data;
  const prior = readShoppingStateHeader(header);
  let recheck = false;
  const turn = await withTimeout(
    orchestrateEkaetteTurn({
      kind: 'chat',
      santaLetters:
        acceptsAgentUi(request) &&
        request.headers.get(storefrontAgentUiContract.santaLetterHeader) ===
          '1',
      messages,
      tenant,
      deadlineMs: Date.now() + deadline,
      signal,
      prior,
      checkpoint,
      onDecision(intent) {
        recheck = intent === 'recheck';
        onDecision?.(intent);
      },
    }),
    deadline,
    'Phone catalog lookup timed out'
  ).catch(
    (): {
      service?: ServiceIntent;
      reply: FastCatalogReply;
      state: undefined;
      checkpoint?: string;
    } => ({
      reply: {
        events: [],
        text: 'I couldn’t check phone prices and stock right now. Please try again or open the product page.',
        catalogChecked: false,
      },
      state: undefined,
    })
  );
  if (request.signal.aborted)
    return withChatTenantHeader(
      createClientClosedRequestResponse(),
      tenant.merchantSlug
    );
  if (!turn) return null;
  const { reply } = turn;
  const retry =
    reply.catalogChecked === false &&
    (recheck || rechecksCurrentPhoneChoice(latest)) &&
    getOgabasseyShoppingHistory(messages).length === messages.length;
  const retryToken = retry ? checkpoint : undefined;
  const retryState = retry ? prior : undefined;
  const state = turn.state ?? retryState;
  const rich = acceptsAgentUi(request);
  const orderAction =
    turn.service === 'orders' &&
    request.headers.get('x-baci-chat-order-actions') === '1';
  const text =
    turn.service === 'orders' && !orderAction
      ? `${reply.text}\n\nhttps://ogabassey.com/account/orders`
      : reply.catalogChecked === false && !state && !retryToken
        ? 'I couldn’t check phone prices and stock right now. Please resend the phone model and any options you want, or open the product page.'
        : reply.text;

  const response = withChatTenantHeader(
    await negotiateChatAgentUiResponse(
      request,
      new Response(
        rich
          ? text
          : formatFastCatalogText(
              { ...reply, text },
              tenant.currencyCode,
              tenant.merchantSlug
            ),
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
  if (
    reply.unavailable ||
    reply.catalogChecked === false ||
    turn.service === 'handoff'
  ) {
    response.headers.set(
      'x-baci-chat-fallback',
      turn.service === 'handoff'
        ? 'handoff'
        : reply.unavailable
          ? 'static'
          : 'catalog_unavailable'
    );
  }
  if ('showWriter' in turn && turn.showWriter)
    response.headers.set(
      storefrontAgentUiContract.actionHeader,
      storefrontAgentUiContract.writeSantaLetter
    );
  if (orderAction)
    response.headers.set(storefrontAgentUiContract.actionHeader, 'orders');
  if (rich && reply.verifiedSources?.length) {
    response.headers.set(
      storefrontAgentUiContract.verifiedSourcesHeader,
      JSON.stringify(reply.verifiedSources)
    );
  }
  response.headers.set('Cache-Control', 'no-store');
  if (state || retryToken)
    response.headers.set(
      'x-baci-shopping-state',
      turn.checkpoint ?? retryToken ?? encodeURIComponent(JSON.stringify(state))
    );
  return response;
}
