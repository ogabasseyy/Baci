import { type NextRequest, NextResponse } from 'next/server';
import { authenticateApiRequest } from '@/lib/api-auth';
import { checkCsrfProtection } from '@/lib/csrf';

export async function POST(request: NextRequest) {
  const headers = { 'Cache-Control': 'private, no-store' };
  try {
    if (!(await checkCsrfProtection(request)).valid) {
      return NextResponse.json(
        { error: 'CSRF validation failed' },
        { status: 403, headers }
      );
    }
    const auth = await authenticateApiRequest(request);
    if (auth.error || !auth.user || !auth.supabase) {
      return NextResponse.json(
        { error: 'Unauthorized' },
        { status: 401, headers }
      );
    }
    return NextResponse.json(
      {
        error: 'Use the Jumia batch wizard to stage products.',
        code: 'JUMIA_UNBATCHED_EXPORT_RETIRED',
      },
      { status: 410, headers }
    );
  } catch {
    return NextResponse.json(
      { error: 'Export unavailable' },
      { status: 500, headers }
    );
  }
}
