/** Observe saved legacy Jumia receipts without settling listing or batch state. */
import { type NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import {
  authenticateApiRequest,
  getMerchantIdForApiUser,
  getUserAccess,
  hasPermission,
} from '@/lib/api-auth';
import { checkCsrfProtection } from '@/lib/csrf';
import { bindRetainedJumiaWebClient } from '@/lib/jumia/bind-retained-jumia-web-client';
import { JumiaApiError, JumiaClient } from '@/lib/jumia/client';
import { getFeedStatus } from '@/lib/jumia/feeds';
import {
  MAX_FEEDS_PER_REQUEST,
  selectPendingFeedIds,
} from '@/lib/jumia/jumia-feed-reconciliation-batch';
import { JumiaRetainedTransportError } from '@/lib/jumia/jumia-retained-transport';
import { logger } from '@/lib/logger';
import { requireMerchantFeatureAccess } from '@/lib/merchant-feature-gates';
import { jumiaFeedStatusQuerySchema } from '@/schemas/jumia-feed-status';
import { AMBIGUOUS_JUMIA_EXPORT_ERROR } from '../export/mark-ambiguous-jumia-export';
import { advanceFeedObservationCursor } from './advance-feed-observation-cursor';
import { describeFeedObservation } from './describe-feed-observation';
import { loadPendingFeedMappings } from './load-pending-feed-mappings';

type FeedObservation =
  | ReturnType<typeof describeFeedObservation>
  | 'NOT_FOUND'
  | 'ERROR';

function isMissingFeed(error: unknown): boolean {
  if (error instanceof JumiaRetainedTransportError) {
    return (
      error.phase === 'attempted' &&
      error.reason === 'upstream' &&
      error.upstreamStatus === 404
    );
  }
  return (
    typeof error === 'object' &&
    error !== null &&
    'status' in error &&
    error.status === 404
  );
}

export async function POST(request: NextRequest) {
  const auth = await authenticateApiRequest(request);
  if (auth.error || !auth.user || !auth.supabase) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const { valid, response } = await checkCsrfProtection(request);
  if (!valid) {
    return (
      response ??
      NextResponse.json({ error: 'CSRF validation failed' }, { status: 403 })
    );
  }
  const parsedQuery = jumiaFeedStatusQuerySchema.safeParse({
    integrationId: new URL(request.url).searchParams.get('integrationId'),
  });
  if (!parsedQuery.success) {
    return NextResponse.json(
      {
        error: 'Invalid integrationId',
        details: z.flattenError(parsedQuery.error),
      },
      { status: 400 }
    );
  }
  const merchantId = await getMerchantIdForApiUser(auth.supabase);
  if (!merchantId) {
    return NextResponse.json({ error: 'Merchant not found' }, { status: 404 });
  }
  const access = await getUserAccess(auth.supabase);
  if (!access || !hasPermission(access, 'integrations', 'manage')) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }
  const featureGateResponse = await requireMerchantFeatureAccess(
    auth.supabase,
    merchantId,
    'marketplace_sync'
  );
  if (featureGateResponse) return featureGateResponse;
  let jumia: JumiaClient;
  try {
    jumia = await JumiaClient.forIntegration(
      auth.supabase,
      merchantId,
      parsedQuery.data.integrationId
    );
    bindRetainedJumiaWebClient(jumia, 'product-feed-status', request.signal);
  } catch (error) {
    const status =
      error instanceof JumiaApiError
        ? error.status >= 400 && error.status < 600
          ? error.status
          : 500
        : 502;
    logger.error({
      message: 'Failed to initialize Jumia feed status client',
      status,
    });
    return NextResponse.json(
      { error: 'Failed to initialize Jumia client' },
      { status }
    );
  }
  const { shopId, marketplaceKey } = jumia;
  const { mappings: pending, error: mappingsError } =
    await loadPendingFeedMappings(
      auth.supabase,
      merchantId,
      shopId,
      marketplaceKey
    );

  if (mappingsError) {
    logger.error({ message: 'Failed to load pending Jumia mappings' });
    return NextResponse.json(
      { error: 'Failed to load pending product feeds' },
      { status: 500 }
    );
  }
  const manualResolutionRequired = pending
    .filter(
      (mapping) =>
        !mapping.last_feed_id &&
        mapping.sync_error === AMBIGUOUS_JUMIA_EXPORT_ERROR
    )
    .map((mapping) => ({
      mappingId: mapping.id,
      sellerSku: mapping.jumia_seller_sku,
    }));
  const feedIds = selectPendingFeedIds(pending, MAX_FEEDS_PER_REQUEST);
  const feeds: Array<{
    feedId: string;
    status: FeedObservation;
    held: number | null;
  }> = [];

  for (const feedId of feedIds) {
    const mappings = pending.filter(
      (mapping) => mapping.last_feed_id === feedId
    );
    let status: FeedObservation;
    try {
      const feed = await getFeedStatus(jumia, feedId);
      status = describeFeedObservation(feed, feedId, mappings);
    } catch (error) {
      if (
        error instanceof JumiaRetainedTransportError &&
        error.phase === 'not-sent'
      ) {
        // Preserve the admission/transport status and do not rotate a feed we
        // were never authorized to check.
        return NextResponse.json(
          { error: 'Jumia feed status is unavailable. Try again later.' },
          { status: error.status }
        );
      }
      status = isMissingFeed(error) ? 'NOT_FOUND' : 'ERROR';
      logger.error({ message: 'Failed to read Jumia feed status', status });
    }

    const held = await advanceFeedObservationCursor(auth.supabase, {
      merchantId,
      shopId,
      marketplaceKey,
      feedId,
      mappingIds: mappings.map((mapping) => mapping.id),
    });
    if (held === null) {
      logger.error({
        message: 'Failed to advance Jumia feed observation cursor',
      });
      // Keep the existing best-effort cursor behavior for transient lookup
      // errors: a local write failure must not prevent later feeds being read.
      if (status !== 'ERROR') {
        return NextResponse.json(
          { error: 'Failed to advance Jumia feed observation cursor' },
          { status: 500 }
        );
      }
    }
    feeds.push({ feedId, status, held });
  }

  return NextResponse.json({
    success: true,
    checked: feeds.length,
    feeds,
    manualResolutionRequired,
  });
}
