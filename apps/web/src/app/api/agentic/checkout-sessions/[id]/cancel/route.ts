import { POST as cancelCheckoutSession } from '@/app/api/agentic/checkout_sessions/[id]/cancel/route';
import { withAgenticRestHeaders } from '@/lib/agentic/agentic-response-headers';
import { adaptCheckoutResponseToUcp } from '@/lib/agentic/ucp-response-adapters';

export async function POST(
  request: Parameters<typeof cancelCheckoutSession>[0],
  props: Parameters<typeof cancelCheckoutSession>[1]
) {
  return withAgenticRestHeaders(
    await adaptCheckoutResponseToUcp(
      await cancelCheckoutSession(request, props)
    ),
    request
  );
}
