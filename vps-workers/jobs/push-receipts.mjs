/**
 * VPS worker: push-receipts
 * Replaces /api/cron/push-receipts running on Vercel.
 * Runs directly against Supabase + Expo — no Vercel Fluid Compute charge.
 *
 * Required env vars (set in /home/bassey/baci-workers/.env):
 *   NEXT_PUBLIC_SUPABASE_URL
 *   SUPABASE_SERVICE_ROLE_KEY
 *   EXPO_ACCESS_TOKEN  (optional but recommended)
 *
 * Crontab: installed by vps-workers/deploy.sh (node path resolved at deploy time)
 */

import { createClient } from '@supabase/supabase-js';
import { config } from 'dotenv';
import { Expo } from 'expo-server-sdk';

config({ path: new URL('../.env', import.meta.url).pathname });

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

if (!supabaseUrl || !serviceRoleKey) {
  console.error(
    '[push-receipts] Missing NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY'
  );
  process.exit(1);
}

const supabase = createClient(supabaseUrl, serviceRoleKey, {
  auth: { persistSession: false },
});

const expo = new Expo({ accessToken: process.env.EXPO_ACCESS_TOKEN });

// Fetch pending tickets older than 15 minutes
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
  console.error('[push-receipts] Failed to fetch pending tickets:', fetchError);
  process.exit(1);
}

if (!pendingTickets || pendingTickets.length === 0) {
  const { error: cleanupError } = await supabase.rpc(
    'cleanup_old_push_tickets'
  );
  if (cleanupError)
    console.error('[push-receipts] Cleanup RPC failed:', cleanupError);
  console.log('[push-receipts] No pending tickets — cleaned up.');
  process.exit(0);
}

const ticketMap = new Map(pendingTickets.map((t) => [t.ticket_id, t]));
const receiptIds = pendingTickets.map((t) => t.ticket_id);
const chunks = expo.chunkPushNotificationReceiptIds(receiptIds);

const deliveredIds = [];
const failedTickets = [];
const tokensToDeactivate = [];
let chunkFailures = 0;
let hadWriteError = false;

for (const chunk of chunks) {
  try {
    const receipts = await expo.getPushNotificationReceiptsAsync(chunk);
    // Missing receipts are still pending. Rotate them behind unchecked tickets.
    const missing = chunk.flatMap((id) => {
      const ticket = ticketMap.get(id);
      return ticket && !Object.hasOwn(receipts, id) ? [ticket.id] : [];
    });
    for (let offset = 0; offset < missing.length; offset += 50) {
      const { error } = await supabase
        .from('push_notification_tickets')
        .update({ checked_at: new Date().toISOString() })
        .in('id', missing.slice(offset, offset + 50));
      if (error) {
        hadWriteError = true;
        console.error('[push-receipts] Failed to rotate missing receipts');
      }
    }

    for (const [receiptId, receipt] of Object.entries(receipts)) {
      const ticket = ticketMap.get(receiptId);
      if (!ticket) continue;

      if (receipt.status === 'ok') {
        deliveredIds.push(ticket.id);
      } else {
        failedTickets.push({
          id: ticket.id,
          error_type: receipt.details?.error ?? null,
          error_message: receipt.message ?? null,
        });
        if (
          receipt.details?.error === 'DeviceNotRegistered' &&
          ticket.push_token
        ) {
          tokensToDeactivate.push(ticket.push_token);
        }
      }
    }
  } catch (err) {
    chunkFailures++;
    console.error(
      '[push-receipts] Receipt chunk failed:',
      err,
      'chunkSize:',
      chunk.length
    );
  }
}

if (chunkFailures === chunks.length && chunks.length > 0) {
  console.error(
    '[push-receipts] All receipt chunks failed — aborting without marking tickets'
  );
  process.exit(1);
}

for (let offset = 0; offset < deliveredIds.length; offset += 50) {
  const { error } = await supabase
    .from('push_notification_tickets')
    .update({ status: 'delivered', checked_at: new Date().toISOString() })
    .in('id', deliveredIds.slice(offset, offset + 50));
  if (error) {
    hadWriteError = true;
    console.error(
      '[push-receipts] Failed to batch-update delivered tickets:',
      error
    );
  }
}

// Batch failed-ticket updates in parallel (50 at a time) to avoid O(N) sequential round-trips
const BATCH_SIZE = 50;
const checkedAt = new Date().toISOString();
for (let i = 0; i < failedTickets.length; i += BATCH_SIZE) {
  const batch = failedTickets.slice(i, i + BATCH_SIZE);
  await Promise.all(
    batch.map(async (ft) => {
      const { error } = await supabase
        .from('push_notification_tickets')
        .update({
          status: 'failed',
          error_type: ft.error_type,
          error_message: ft.error_message,
          checked_at: checkedAt,
        })
        .eq('id', ft.id);
      if (error) {
        hadWriteError = true;
        console.error(
          '[push-receipts] Failed to mark ticket failed:',
          ft.id,
          error
        );
      }
    })
  );
}

const TOKEN_BATCH = 50;
for (let i = 0; i < tokensToDeactivate.length; i += TOKEN_BATCH) {
  const tokenBatch = tokensToDeactivate.slice(i, i + TOKEN_BATCH);
  const { error } = await supabase
    .from('push_tokens')
    .update({ is_active: false })
    .in('token', tokenBatch);
  if (error) {
    hadWriteError = true;
    console.error('[push-receipts] Failed to deactivate tokens batch:', error);
  }
}

const { error: cleanupError } = await supabase.rpc('cleanup_old_push_tickets');
if (cleanupError)
  console.error('[push-receipts] Cleanup RPC failed:', cleanupError);

console.log(
  `[push-receipts] Done — checked=${pendingTickets.length}, delivered=${deliveredIds.length}, failed=${failedTickets.length}, chunkFailures=${chunkFailures}`
);
if (hadWriteError) {
  process.exit(1);
}
