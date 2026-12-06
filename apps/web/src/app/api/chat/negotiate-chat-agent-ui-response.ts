import { formatEkaetteReplyText } from '@baci/shared/storefront';
import {
  type StorefrontAgentUiEvent,
  storefrontAgentUiContract,
} from '@/schemas/storefront-agent-ui-contract';

import { acceptsAgentUi } from './accepts-agent-ui';
/**
 * Preserves the legacy text response unless the widget explicitly opts into
 * the versioned agent-UI transport.
 */
export async function negotiateChatAgentUiResponse(
  request: Request,
  response: Response,
  events: StorefrontAgentUiEvent[] = []
): Promise<Response> {
  const rich = acceptsAgentUi(request);
  const plain =
    response.headers
      .get('Content-Type')
      ?.split(';', 1)[0]
      .trim()
      .toLowerCase() === 'text/plain';
  if (!response.body || (!rich && !plain)) return response;

  const text = formatEkaetteReplyText(await response.text());
  const headers = new Headers(response.headers);
  headers.delete('Content-Encoding');
  headers.delete('Content-Length');
  let body = text;
  if (rich) {
    body = JSON.stringify(
      storefrontAgentUiContract.responseSchema.parse({
        events,
        text,
        version: 1,
      })
    );
    headers.set(
      'Content-Type',
      `${storefrontAgentUiContract.mediaType}; charset=utf-8`
    );
    headers.set('Cache-Control', 'no-store');
  }

  return new Response(body, {
    headers,
    status: response.status,
    statusText: response.statusText,
  });
}
