import { after, type NextRequest, NextResponse } from 'next/server';
import { getCronSecret } from '@/env';
import { constantTimeEqual } from '@/lib/constant-time-equal';
import {
  finalizeDueQuizEvents,
  publishQuizEdgeUpdates,
} from '@/lib/quiz/finalize-due-quiz-events';
import {
  getQuizEdgeWorkerUrl,
  getQuizInternalCoordinatorSecret,
} from '@/lib/quiz/quiz-edge-config';

export const maxDuration = 300;

function getAuthorizationError(request: NextRequest) {
  const cronSecret = getCronSecret();
  if (!cronSecret) {
    return NextResponse.json(
      { error: 'Server misconfigured' },
      { status: 500 }
    );
  }

  const authorization = request.headers.get('Authorization');
  if (
    !authorization ||
    !constantTimeEqual(authorization, `Bearer ${cronSecret}`)
  ) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  return null;
}

/** Authenticated manual fallback for the flock-protected direct VPS worker. */
export async function GET(request: NextRequest) {
  const error = getAuthorizationError(request);
  if (error) return error;
  const result = await finalizeDueQuizEvents();
  return NextResponse.json(result.body, { status: result.status });
}

/** VPS transport for the existing bounded Edge publication and privacy sweeps. */
export async function POST(request: NextRequest) {
  const error = getAuthorizationError(request);
  if (error) return error;
  if (!getQuizEdgeWorkerUrl() || !getQuizInternalCoordinatorSecret()) {
    return NextResponse.json(
      { error: 'Edge publication unavailable' },
      { status: 503, headers: { 'Retry-After': '5' } }
    );
  }
  const force = request.headers.get('x-quiz-refresh-snapshot') === '1';
  return NextResponse.json(await publishQuizEdgeUpdates(force, after));
}
