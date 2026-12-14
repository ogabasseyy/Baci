import { hasValidCronSecret } from '@/lib/cron-secret-auth';
import { processRetailGiftCardQueue } from '@/lib/gift-cards/retail-worker';

export const maxDuration = 60;

export async function GET(request: Request) {
  if (!hasValidCronSecret(request.headers, process.env.CRON_SECRET)) {
    return Response.json({ error: 'Unauthorized' }, { status: 401 });
  }
  try {
    const result = await processRetailGiftCardQueue();
    return Response.json(result, {
      status: result.status === 'ok' ? 200 : 503,
    });
  } catch {
    console.error('[gift-card-retail] Scheduled worker failed');
    return Response.json({ status: 'unavailable' }, { status: 503 });
  }
}
