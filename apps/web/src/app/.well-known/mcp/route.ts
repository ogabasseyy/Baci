import type { NextResponse } from 'next/server';
import { createPublicMcpManifestResponse } from '@/lib/agentic/public-mcp-manifest';

export function GET(request: Request): Promise<NextResponse> {
  return createPublicMcpManifestResponse(request);
}
