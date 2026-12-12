import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';
import { type AwsSesConfig, getAwsSesConfig } from '@/lib/aws-ses/config';
import { readCampaignBatch } from './campaign-batch';
import {
  dispatchEmailCampaign,
  type EmailCampaignRow,
} from './campaign-dispatcher';
import { reevaluateCampaignReputation } from './campaign-summary-store';
import type { SesFetchImplementation } from './client';

export interface ProcessEmailCampaignQueueOptions {
  campaignId?: string;
  batchSize?: number;
  paceDelayMs?: number;
  maxBatchesPerRun?: number;
  now?: Date;
  config?: AwsSesConfig;
  fetchImpl?: SesFetchImplementation;
  sleepImpl?: (ms: number) => Promise<void>;
}

export interface CampaignQueueItemSummary {
  campaignId: string;
  merchantId: string;
  status: EmailCampaignRow['status'] | 'skipped_future';
  sent: number;
  failed: number;
  remainingEligible: number;
  quotaReached: boolean;
  pauseReason?: string;
  error?: string;
}

interface QueuedCampaignCandidate {
  id: string;
  merchant_id: string;
  status: 'scheduled' | 'sending';
  scheduled_at: string | null;
}

export async function processEmailCampaignQueue(
  supabase: SupabaseClient,
  options: ProcessEmailCampaignQueueOptions = {}
): Promise<CampaignQueueItemSummary[]> {
  const config = options.config ?? getAwsSesConfig();
  if (!config.configured) {
    throw new Error('AWS SES is not configured');
  }

  const batchSize = options.batchSize ?? 200;
  const paceDelayMs = options.paceDelayMs ?? 100;
  const maxBatches = options.maxBatchesPerRun ?? 10;
  const now = options.now ?? new Date();

  let query = supabase
    .from('email_campaigns')
    .select('id, merchant_id, status, scheduled_at')
    .in('status', ['scheduled', 'sending'])
    .order('created_at', { ascending: true });

  if (options.campaignId) {
    query = query.eq('id', options.campaignId);
  }

  const { data: candidates, error } = await query;
  if (error) {
    throw new Error(`Failed to query queued campaigns: ${error.message}`);
  }

  const results: CampaignQueueItemSummary[] = [];
  for (const row of (candidates ?? []) as QueuedCampaignCandidate[]) {
    if (
      row.status === 'scheduled' &&
      row.scheduled_at &&
      new Date(row.scheduled_at).getTime() > now.getTime()
    ) {
      results.push({
        campaignId: row.id,
        merchantId: row.merchant_id,
        status: 'skipped_future',
        sent: 0,
        failed: 0,
        remainingEligible: 0,
        quotaReached: false,
      });
      continue;
    }

    let totalSent = 0;
    let totalFailed = 0;
    let remainingEligible = 0;
    let quotaReached = false;
    let finalStatus: EmailCampaignRow['status'] = row.status;
    let pauseReason: string | undefined;
    let errorMessage: string | undefined;

    for (let batchIndex = 0; batchIndex < maxBatches; batchIndex += 1) {
      try {
        const batchResult = await dispatchEmailCampaign({
          campaignId: row.id,
          merchantId: row.merchant_id,
          supabase,
          batchLimit: batchSize,
          readBatch: readCampaignBatch,
          paceDelayMs,
          returnOnQuotaReached: true,
          config,
          fetchImpl: options.fetchImpl,
          sleepImpl: options.sleepImpl,
        });

        totalSent += batchResult.sent;
        totalFailed += batchResult.failed;
        remainingEligible = batchResult.remainingEligible;
        finalStatus = batchResult.status;
        quotaReached = Boolean(batchResult.quotaReached);

        if (
          remainingEligible === 0 ||
          quotaReached ||
          (batchResult.sent === 0 && batchResult.failed > 0)
        ) {
          break;
        }
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        if (message.toLowerCase().includes('paused')) {
          const { error: pauseError } = await supabase
            .from('email_campaigns')
            .update({
              status: 'paused',
              updated_at: new Date().toISOString(),
            })
            .eq('id', row.id);
          if (pauseError) {
            throw new Error(
              `Failed to mark campaign ${row.id} paused: ${pauseError.message}`
            );
          }
          pauseReason = message;
          finalStatus = 'paused';
          break;
        }
        const { data: summary, error: failUpdateError } = await supabase
          .from('email_campaigns')
          .update({
            status: 'failed',
            // The campaign trigger derives the count from persisted receipts.
            sent_count: 0,
            updated_at: new Date().toISOString(),
          })
          .eq('id', row.id)
          .select('status, tenant_id, sent_count')
          .maybeSingle<{
            status: EmailCampaignRow['status'];
            tenant_id: string | null;
            sent_count: number;
          }>();
        if (failUpdateError) {
          console.error(
            `[Email Queue] Failed to mark campaign ${row.id} failed: ${failUpdateError.message}`
          );
        }
        if (summary?.tenant_id && summary.sent_count > 0) {
          try {
            await reevaluateCampaignReputation(
              supabase,
              row.id,
              summary.tenant_id
            );
          } catch (reputationError) {
            console.error(
              '[Email Queue] Failed to reevaluate campaign reputation',
              {
                campaignId: row.id,
                error: reputationError,
              }
            );
          }
        }
        console.error(
          `[Email Queue] Campaign ${row.id} (merchant ${row.merchant_id}) failed: ${message}`
        );
        errorMessage = message;
        finalStatus = summary?.status ?? 'failed';
        totalFailed = Math.max(totalFailed, 1);
        break;
      }
    }

    results.push({
      campaignId: row.id,
      merchantId: row.merchant_id,
      status: finalStatus,
      sent: totalSent,
      failed: totalFailed,
      remainingEligible,
      quotaReached,
      ...(pauseReason ? { pauseReason } : {}),
      ...(errorMessage ? { error: errorMessage } : {}),
    });
  }

  return results;
}
