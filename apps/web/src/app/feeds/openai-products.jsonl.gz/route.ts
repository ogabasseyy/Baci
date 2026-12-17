import type { NextRequest } from 'next/server';
import { createPublicOpenAIFeedResponse } from '@/app/feeds/openai-feed-response';

export const maxDuration = 60;

export async function GET(request: NextRequest) {
  const snapshot = await createPublicOpenAIFeedResponse(request, 'businessHub');
  if (!snapshot.ok || !snapshot.body) return snapshot;

  // Gzip is the file format. HTTP Content-Encoding would cause clients to
  // transparently decompress the file before Business Hub validates it.
  const headers = new Headers(snapshot.headers);
  headers.set('Content-Type', 'application/gzip');
  headers.set(
    'Content-Disposition',
    'attachment; filename="openai-products.jsonl.gz"'
  );
  headers.delete('Content-Length');
  headers.delete('Content-Encoding');
  return new Response(
    snapshot.body.pipeThrough(new CompressionStream('gzip')),
    { headers }
  );
}
