import { Expo } from 'expo-server-sdk';
import { type NextRequest, NextResponse } from 'next/server';
import { getCronSecret, getExpoAccessToken } from '@/env';
import { chunkArray, SUPABASE_IN_FILTER_CHUNK_SIZE } from '@/lib/chunk-array';
import { constantTimeEqual } from '@/lib/constant-time-equal';
import { logger } from '@/lib/logger';
import { createAdminClient } from '@/lib/supabase/admin';

// Manual fallback only - DO NOT re-enable Vercel Cron for this route.
// Scheduled execution lives in vps-workers; keep CRON_SECRET gating intact.
const expo = new Expo({ accessToken: getExpoAccessToken() });

export async function GET(request: NextRequest) {
  // Auth: fail-closed when CRON_SECRET is not configured
  const cronSecret = getCronSecret();
  if (!cronSecret) {
    return NextResponse.json(
      { error: 'Server misconfigured' },
      { status: 500 }
    );
  }

  const authHeader = request.headers.get('Authorization');
  const expectedToken = `Bearer ${cronSecret}`;
  if (!authHeader || !constantTimeEqual(authHeader, expectedToken)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const supabase = createAdminClient();

  // Fetch pending tickets older than 15 minutes (Expo needs time to process)
  const { data: pendingTickets, error: fetchError } = await supabase
    .from('push_notification_tickets')
    .select('id, ticket_id, push_token')
    .eq('status', 'pending')
    .lt('created_at', new Date(Date.now() - 15 * 60 * 1000).toISOString())
    // Expo drops receipts after 24h. Never let expired or missing IDs
    // monopolize the batch before newly eligible tickets get a first check.
    .gte('created_at', new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString())
    .order('checked_at', { ascending: true, nullsFirst: true })
    .order('created_at', { ascending: true })
    .order('id', { ascending: true })
    .limit(1000);

  if (fetchError) {
    logger.error({
      message: 'Failed to fetch pending push tickets',
      error: fetchError,
    });
    return NextResponse.json({ error: 'Database read error' }, { status: 500 });
  }

  if (!pendingTickets || pendingTickets.length === 0) {
    // Still run cleanup on empty results — this is the only invocation per cron run
    const { error: cleanupError } = await supabase.rpc(
      'cleanup_old_push_tickets'
    );
    if (cleanupError) {
      logger.error({ message: 'Cleanup RPC failed', error: cleanupError });
    }
    return NextResponse.json({ checked: 0, cleaned: !cleanupError });
  }

  // Build O(1) lookup map instead of O(n) .find() per receipt
  const ticketMap = new Map(pendingTickets.map((t) => [t.ticket_id, t]));

  const receiptIds = pendingTickets.map((t) => t.ticket_id);
  const chunks = expo.chunkPushNotificationReceiptIds(receiptIds);

  const deliveredIds: string[] = [];
  const failedTickets: Array<{
    id: string;
    error_type: string | null;
    error_message: string | null;
  }> = [];
  const tokensToDeactivate = new Map<string, string[]>();
  const missing: string[] = [];
  let chunkFailures = 0;
  let writeFailures = 0;

  for (const chunk of chunks) {
    try {
      const receipts = await expo.getPushNotificationReceiptsAsync(chunk);

      for (const receiptId of chunk) {
        const ticket = ticketMap.get(receiptId);
        if (!ticket) continue;
        const receipt = Object.hasOwn(receipts, receiptId)
          ? receipts[receiptId]
          : undefined;
        if (receipt?.status !== 'ok' && receipt?.status !== 'error') {
          missing.push(ticket.id);
          continue;
        }
        if (receipt.status === 'ok') {
          deliveredIds.push(ticket.id);
        } else {
          failedTickets.push({
            id: ticket.id,
            error_type: receipt.details?.error ?? null,
            error_message: receipt.message ?? null,
          });

          // Receipt-time pruning is limited to DeviceNotRegistered (Expo's
          // token-specific stop-sending signal). InvalidCredentials stays
          // report-only here: receipts carry no platform metadata, so the
          // isolated-vs-credential-outage distinction the send path makes
          // (see push-token-errors.ts) is impossible in this cron.
          if (
            receipt.details?.error === 'DeviceNotRegistered' &&
            ticket.push_token
          ) {
            const tokenList =
              tokensToDeactivate.get('DeviceNotRegistered') ?? [];
            tokenList.push(ticket.push_token);
            tokensToDeactivate.set('DeviceNotRegistered', tokenList);
          }
        }
      }
    } catch (error) {
      chunkFailures++;
      logger.error({
        message: 'Receipt polling chunk failed',
        error,
        chunkSize: chunk.length,
      });
    }
  }

  // Rotate unknown outcomes behind unchecked tickets.
  for (let offset = 0; offset < missing.length; offset += 50) {
    const { error } = await supabase
      .from('push_notification_tickets')
      .update({ checked_at: new Date().toISOString() })
      .in('id', missing.slice(offset, offset + 50));
    if (error) {
      writeFailures++;
      logger.error({ message: 'Failed to rotate missing receipts' });
    }
  }

  // Batch update delivered tickets
  for (const batch of chunkArray(deliveredIds, SUPABASE_IN_FILTER_CHUNK_SIZE)) {
    const { error: deliveredError } = await supabase
      .from('push_notification_tickets')
      .update({
        status: 'delivered',
        checked_at: new Date().toISOString(),
      })
      .in('id', batch);
    if (deliveredError) {
      writeFailures++;
      logger.error({
        message: 'Failed to batch-update delivered tickets',
        error: deliveredError,
      });
    }
  }

  // Update failed tickets individually (each may have different error details)
  for (const ft of failedTickets) {
    const { error: failedError } = await supabase
      .from('push_notification_tickets')
      .update({
        status: 'failed',
        error_type: ft.error_type,
        error_message: ft.error_message,
        checked_at: new Date().toISOString(),
      })
      .eq('id', ft.id);
    if (failedError) {
      writeFailures++;
      logger.error({
        message: 'Failed to update ticket as failed',
        ticketId: ft.id,
        error: failedError,
      });
    }
  }

  // Deactivate undeliverable tokens, recording why for auditability.
  // Chunked: .in() values ride in the request URL, and a single run can
  // surface up to 1000 dead tokens — an unchunked list would 414.
  for (const [reason, tokenList] of tokensToDeactivate) {
    for (const tokenChunk of chunkArray(
      tokenList,
      SUPABASE_IN_FILTER_CHUNK_SIZE
    )) {
      const { error: deactivateError } = await supabase
        .from('push_tokens')
        .update({
          is_active: false,
          deactivation_reason: reason,
          deactivated_at: new Date().toISOString(),
        })
        .in('token', tokenChunk);
      if (deactivateError) {
        writeFailures++;
        logger.error({
          message: 'Failed to deactivate tokens',
          reason,
          error: deactivateError,
        });
      }
    }
  }

  // Cleanup old tickets
  const { error: cleanupError } = await supabase.rpc(
    'cleanup_old_push_tickets'
  );
  if (cleanupError) {
    logger.error({ message: 'Cleanup RPC failed', error: cleanupError });
  }

  const responseBody = {
    checked: pendingTickets.length,
    delivered: deliveredIds.length,
    failed: failedTickets.length,
    chunkFailures,
    writeFailures,
    cleaned: !cleanupError,
  };

  // Return 207 (Multi-Status) for partial receipt or persistence failures
  const status = chunkFailures > 0 || writeFailures > 0 ? 207 : 200;
  return NextResponse.json(responseBody, { status });
}
