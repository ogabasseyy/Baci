import type { NextRequest } from 'next/server';
import { handleQuizCheckIn } from '../check-in/handler';
export function POST(
  request: NextRequest,
  context: { params: Promise<{ eventId: string }> }
) {
  return handleQuizCheckIn(request, context, true);
}
