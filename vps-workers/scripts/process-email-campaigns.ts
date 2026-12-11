import 'dotenv/config';
import process from 'node:process';
import { pathToFileURL } from 'node:url';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import {
  getAwsSesConfig,
  getEmailCampaignWorkerBatchSize,
  getEmailCampaignWorkerMaxBatches,
  getEmailCampaignWorkerPaceMs,
} from '../../apps/web/src/lib/aws-ses/config';
import {
  type CampaignQueueItemSummary,
  processEmailCampaignQueue,
} from '../../apps/web/src/lib/aws-ses/process-email-campaign-queue';

function createWorkerSupabaseClient(): SupabaseClient {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!url || !serviceKey) {
    throw new Error(
      'NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required'
    );
  }
  return createClient(url, serviceKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
}

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

interface ProcessEmailCampaignsCliOptions {
  env?: Record<string, string | undefined>;
  supabase?: SupabaseClient;
  processQueue?: typeof processEmailCampaignQueue;
}

function getTriggeredCampaignId(
  env: Record<string, string | undefined>
): string | undefined {
  const rawId = env.EMAIL_CAMPAIGN_TRIGGER_ID?.trim();
  if (!rawId) {
    return undefined;
  }
  if (!UUID_PATTERN.test(rawId)) {
    throw new Error('EMAIL_CAMPAIGN_TRIGGER_ID must be a valid UUID');
  }
  return rawId;
}

function summarizeCampaignResults(results: CampaignQueueItemSummary[]) {
  const totals = results.reduce(
    (acc, item) => ({
      sent: acc.sent + item.sent,
      failed: acc.failed + item.failed,
      remainingEligible: acc.remainingEligible + item.remainingEligible,
    }),
    { sent: 0, failed: 0, remainingEligible: 0 }
  );

  return {
    campaignsProcessed: results.length,
    ...totals,
    results,
  };
}

export async function runProcessEmailCampaignsCli({
  env = process.env,
  supabase,
  processQueue = processEmailCampaignQueue,
}: ProcessEmailCampaignsCliOptions = {}): Promise<number> {
  const campaignId = getTriggeredCampaignId(env);
  const sesConfig = getAwsSesConfig();
  if (!sesConfig.configured) {
    throw new Error(
      'AWS SES is not configured. Set AWS_SES_ACCESS_KEY_ID and AWS_SES_SECRET_ACCESS_KEY.'
    );
  }

  const db = supabase ?? createWorkerSupabaseClient();
  const results = await processQueue(db, {
    campaignId,
    batchSize: getEmailCampaignWorkerBatchSize(),
    paceDelayMs: getEmailCampaignWorkerPaceMs(),
    maxBatchesPerRun: getEmailCampaignWorkerMaxBatches(),
    config: sesConfig,
  });

  console.log(
    JSON.stringify(
      {
        ranAt: new Date().toISOString(),
        ...summarizeCampaignResults(results),
      },
      null,
      2
    )
  );

  return results.some((item) => item.status === 'failed' || item.failed > 0)
    ? 1
    : 0;
}

const currentFile = process.argv[1]
  ? pathToFileURL(process.argv[1]).href
  : null;

if (import.meta.url === currentFile) {
  runProcessEmailCampaignsCli()
    .then((exitCode) => {
      process.exitCode = exitCode;
    })
    .catch((error: unknown) => {
      console.error(error instanceof Error ? error.stack || error.message : error);
      process.exitCode = 1;
    });
}
