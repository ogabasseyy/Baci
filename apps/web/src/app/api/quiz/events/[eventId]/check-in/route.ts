import type { NextRequest } from 'next/server';
import { handleQuizCheckIn } from './handler';
export function POST(
  request: NextRequest,
  context: { params: Promise<{ eventId: string }> }
) {
  return handleQuizCheckIn(request, context, false);
}
