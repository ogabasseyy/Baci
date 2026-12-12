import { type NextRequest, NextResponse } from 'next/server';
import {
  authenticateApiRequest,
  getUserAccess,
  hasPermission,
} from '@/lib/api-auth';
import {
  dispatchEmailCampaign,
  queueEmailCampaignForWorker,
} from '@/lib/aws-ses/campaign-dispatcher';
import { getAwsSesConfig } from '@/lib/aws-ses/config';
import { triggerEmailCampaignWorker } from '@/lib/aws-ses/trigger-email-campaign-worker';
import { checkCsrfProtection } from '@/lib/csrf';
import { logger } from '@/lib/logger';
import {
  emailCampaignIdParamsSchema,
  sendEmailCampaignSchema,
} from '@/schemas/email-campaigns';

interface RouteParams {
  params: Promise<{ id: string }>;
}

export async function POST(request: NextRequest, { params }: RouteParams) {
  const auth = await authenticateApiRequest(request);
  if (auth.error || !auth.user || !auth.supabase) {
    return NextResponse.json(
      { error: auth.error || 'Unauthorized' },
      { status: 401 }
    );
  }

  const csrf = await checkCsrfProtection(request);
  if (!csrf.valid) {
    return (
      csrf.response ??
      NextResponse.json({ error: 'CSRF validation failed' }, { status: 403 })
    );
  }

  const parsedParams = emailCampaignIdParamsSchema.safeParse(await params);
  if (!parsedParams.success) {
    return NextResponse.json({ error: 'Invalid campaign ID' }, { status: 400 });
  }

  const access = await getUserAccess(auth.supabase);
  if (!access) {
    return NextResponse.json({ error: 'Merchant not found' }, { status: 404 });
  }
  if (!hasPermission(access, 'marketing', 'edit')) {
    return NextResponse.json({ error: 'Permission denied' }, { status: 403 });
  }

  const rawBody = await request.text();
  let body: unknown = {};
  if (rawBody.trim().length > 0) {
    try {
      body = JSON.parse(rawBody);
    } catch {
      return NextResponse.json(
        { error: 'Malformed JSON body' },
        { status: 400 }
      );
    }
    if (body === null || typeof body !== 'object' || Array.isArray(body)) {
      return NextResponse.json(
        { error: 'Request body must be a JSON object' },
        { status: 400 }
      );
    }
  }
  const parsedBody = sendEmailCampaignSchema.safeParse(body);
  if (!parsedBody.success) {
    return NextResponse.json(
      { error: 'Invalid input', details: parsedBody.error.flatten() },
      { status: 400 }
    );
  }

  const sesConfig = getAwsSesConfig();
  // Only the provisioned merchant can hand batches to the scoped VPS worker.
  const workerOnlyBatch =
    !parsedBody.data.testEmail &&
    process.env.EMAIL_CAMPAIGN_WORKER_MERCHANT_ID?.trim() === access.merchantId;
  if (!sesConfig.configured && !workerOnlyBatch) {
    return NextResponse.json(
      {
        error: 'Email sending is unavailable for this store.',
        code: 'ses_not_configured',
      },
      { status: 503 }
    );
  }

  try {
    if (parsedBody.data.testEmail) {
      const summary = await dispatchEmailCampaign({
        campaignId: parsedParams.data.id,
        merchantId: access.merchantId,
        supabase: auth.supabase,
        testEmail: parsedBody.data.testEmail,
        batchLimit: parsedBody.data.batchLimit,
        config: sesConfig,
      });
      return NextResponse.json({ summary });
    }

    const summary = await queueEmailCampaignForWorker({
      campaignId: parsedParams.data.id,
      merchantId: access.merchantId,
      supabase: auth.supabase,
      config: sesConfig,
    });

    let triggered = false;
    try {
      const triggerResult = await triggerEmailCampaignWorker({
        campaignId: parsedParams.data.id,
        merchantId: access.merchantId,
        source: 'api',
      });
      triggered = triggerResult.triggered;
      if (!triggerResult.triggered) {
        logger.warn({
          message:
            'Email campaign queued; worker trigger not configured — run the VPS email campaign worker to process queued campaigns',
          campaignId: parsedParams.data.id,
          merchantId: access.merchantId,
          reason: triggerResult.reason,
        });
      }
    } catch (triggerError) {
      logger.warn({
        message:
          'Email campaign queued; worker trigger failed — run the VPS email campaign worker to process queued campaigns',
        campaignId: parsedParams.data.id,
        merchantId: access.merchantId,
        error: triggerError,
      });
    }

    return NextResponse.json(
      { queued: true, triggered, summary },
      { status: 202 }
    );
  } catch (error) {
    const message =
      error instanceof Error ? error.message : 'Failed to send campaign';
    const status = message === 'Campaign not found' ? 404 : 400;
    return NextResponse.json({ error: message }, { status });
  }
}
