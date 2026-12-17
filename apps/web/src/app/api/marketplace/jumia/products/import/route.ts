import { type NextRequest, NextResponse } from 'next/server';
import { authenticateApiRequest } from '@/lib/api-auth';
import { checkCsrfProtection } from '@/lib/csrf';
import { logger } from '@/lib/logger';

export async function POST(req: NextRequest) {
  try {
    const { valid, response } = await checkCsrfProtection(req);
    if (!valid) {
      return (
        response ??
        NextResponse.json({ error: 'CSRF validation failed' }, { status: 403 })
      );
    }

    const auth = await authenticateApiRequest(req);
    if (auth.error || !auth.user || !auth.supabase) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    // Refuse every legacy payload without reading it or resolving a merchant.
    return NextResponse.json(
      {
        error: 'Jumia product import has been retired.',
        code: 'JUMIA_PRODUCT_IMPORT_RETIRED',
      },
      { status: 410, headers: { 'Cache-Control': 'no-store' } }
    );
  } catch {
    logger.error({ message: 'Jumia product import retirement check failed' });
    return NextResponse.json({ error: 'Import failed' }, { status: 500 });
  }
}
