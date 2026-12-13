import { handleAgenticCheckoutSessionComplete } from '@/app/api/agentic/checkout_sessions/[id]/complete/checkout-session-complete-handler';
import { withAgenticRestHeaders } from '@/lib/agentic/agentic-response-headers';
import { adaptUcpCheckoutCompleteRequestBody } from '@/lib/agentic/ucp-request-adapters';
import { adaptCheckoutResponseToUcp } from '@/lib/agentic/ucp-response-adapters';

export async function POST(
  request: Parameters<typeof handleAgenticCheckoutSessionComplete>[0],
  props: Parameters<typeof handleAgenticCheckoutSessionComplete>[1]
) {
  return withAgenticRestHeaders(
    await adaptCheckoutResponseToUcp(
      await handleAgenticCheckoutSessionComplete(request, props, {
        requestBodyAdapter: adaptUcpCheckoutCompleteRequestBody,
      })
    ),
    request
  );
}
