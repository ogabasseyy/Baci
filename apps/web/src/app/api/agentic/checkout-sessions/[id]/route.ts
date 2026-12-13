import { handleAgenticCheckoutSessionUpdate } from '@/app/api/agentic/checkout_sessions/[id]/checkout-session-update-handler';
import { GET as getCheckoutSession } from '@/app/api/agentic/checkout_sessions/[id]/route';
import { withAgenticRestHeaders } from '@/lib/agentic/agentic-response-headers';
import { adaptUcpCheckoutUpdateRequestBody } from '@/lib/agentic/ucp-request-adapters';
import { adaptCheckoutResponseToUcp } from '@/lib/agentic/ucp-response-adapters';

type RouteProps = Parameters<typeof getCheckoutSession>[1];

export async function GET(
  request: Parameters<typeof getCheckoutSession>[0],
  props: RouteProps
) {
  return withAgenticRestHeaders(
    await adaptCheckoutResponseToUcp(await getCheckoutSession(request, props)),
    request
  );
}

export async function POST(
  request: Parameters<typeof handleAgenticCheckoutSessionUpdate>[0],
  props: Parameters<typeof handleAgenticCheckoutSessionUpdate>[1]
) {
  return withAgenticRestHeaders(
    await adaptCheckoutResponseToUcp(
      await handleAgenticCheckoutSessionUpdate(request, props, {
        requestBodyAdapter: adaptUcpCheckoutUpdateRequestBody,
      })
    ),
    request
  );
}

export async function PUT(
  request: Parameters<typeof handleAgenticCheckoutSessionUpdate>[0],
  props: Parameters<typeof handleAgenticCheckoutSessionUpdate>[1]
) {
  return withAgenticRestHeaders(
    await adaptCheckoutResponseToUcp(
      await handleAgenticCheckoutSessionUpdate(request, props, {
        requestBodyAdapter: adaptUcpCheckoutUpdateRequestBody,
      })
    ),
    request
  );
}
