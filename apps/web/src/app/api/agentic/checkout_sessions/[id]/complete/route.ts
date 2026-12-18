import type { NextRequest } from 'next/server';
import { withAgenticRestHeaders } from '@/lib/agentic/agentic-response-headers';
import { handleAgenticCheckoutSessionComplete } from './checkout-session-complete-handler';

type SessionRouteProps = { params: Promise<{ id: string }> };

export async function POST(request: NextRequest, props: SessionRouteProps) {
  return withAgenticRestHeaders(
    await handleAgenticCheckoutSessionComplete(request, props),
    request
  );
}
