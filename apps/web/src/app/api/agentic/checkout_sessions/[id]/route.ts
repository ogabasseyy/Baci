import type { NextRequest } from 'next/server';
import { withAgenticRestHeaders } from '@/lib/agentic/agentic-response-headers';
import { handleAgenticCheckoutSessionUpdate } from './checkout-session-update-handler';
import { handleAgenticCheckoutSessionGet } from './route-get-handler';

type SessionRouteProps = { params: Promise<{ id: string }> };

export async function GET(request: NextRequest, props: SessionRouteProps) {
  return withAgenticRestHeaders(
    await handleAgenticCheckoutSessionGet(request, props),
    request
  );
}

export async function POST(request: NextRequest, props: SessionRouteProps) {
  return withAgenticRestHeaders(
    await handleAgenticCheckoutSessionUpdate(request, props),
    request
  );
}

export async function PUT(request: NextRequest, props: SessionRouteProps) {
  return withAgenticRestHeaders(
    await handleAgenticCheckoutSessionUpdate(request, props),
    request
  );
}
