import { cookies } from 'next/headers';
import { type NextRequest, NextResponse } from 'next/server';
import { checkCsrfProtection } from '@/lib/csrf';
import { logger } from '@/lib/logger';
import { createClient } from '@/lib/supabase/server';

export async function POST(request: NextRequest) {
  try {
    const { valid: csrfValid, response: csrfResponse } =
      await checkCsrfProtection(request);
    if (!csrfValid) {
      return (
        csrfResponse ??
        NextResponse.json({ error: 'CSRF validation failed' }, { status: 403 })
      );
    }

    const cookieStore = await cookies();
    const supabase = createClient(cookieStore);
    const {
      data: { user },
      error,
    } = await supabase.auth.getUser();

    if (error || !user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    // The integration-wide contract is retired; neither query nor body can select work.
    return NextResponse.json(
      {
        code: 'jumia_stock_sync_retired',
        error: 'Integration-wide Jumia stock sync is no longer supported.',
      },
      {
        status: 410,
        headers: { 'Cache-Control': 'no-store' },
      }
    );
  } catch {
    logger.error({ message: 'Failed to verify retired Jumia stock request' });
    return NextResponse.json(
      { error: 'Unable to verify request' },
      { status: 500 }
    );
  }
}
