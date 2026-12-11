import type { NextRequest } from 'next/server';
import { withAgenticRestHeaders } from '@/lib/agentic/agentic-response-headers';
import { handleAgenticCheckoutSessionCreate } from './checkout-session-create-handler';

export async function POST(request: NextRequest) {
  return withAgenticRestHeaders(
    await handleAgenticCheckoutSessionCreate(request),
    request
  );
}
