import type { NextResponse } from 'next/server';
import { createMcpServerCardResponse } from '@/lib/agentic/build-mcp-server-card-response';

export function GET(request?: Request): Promise<NextResponse> {
  return createMcpServerCardResponse(request);
}
