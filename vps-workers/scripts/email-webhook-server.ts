import { timingSafeEqual } from 'node:crypto';
import {
  createServer,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from 'node:http';
import process from 'node:process';
import { pathToFileURL } from 'node:url';
import type { SupabaseClient } from '@supabase/supabase-js';
import { createEmailWorkerClient } from '../../apps/web/src/lib/aws-ses/email-worker-client';
import type { EmailWebhookForwardPayload } from '../../apps/web/src/lib/aws-ses/forward-email-webhook';
import { processEmailUnsubscribe } from '../../apps/web/src/lib/aws-ses/unsubscribe-processor';
import { processSesWebhookEvent } from '../../apps/web/src/lib/aws-ses/webhook-processor';
import { runProcessEmailCampaignsCli } from './process-email-campaigns';

const MAX_BODY_BYTES = 1024 * 1024;
const VALID_SES_EVENT_TYPES = new Set(['Bounce', 'Complaint', 'Delivery']);


function isAuthorizedBearer(
  headerValue: string | undefined,
  expectedSecret: string
): boolean {
  if (!headerValue?.startsWith('Bearer ')) {
    return false;
  }
  const provided = Buffer.from(headerValue.slice('Bearer '.length).trim());
  const expected = Buffer.from(expectedSecret);
  if (provided.length !== expected.length || provided.length === 0) {
    return false;
  }
  return timingSafeEqual(provided, expected);
}

function sendJson(
  res: ServerResponse,
  statusCode: number,
  body: Record<string, unknown>
): void {
  res.writeHead(statusCode, { 'content-type': 'application/json' });
  res.end(JSON.stringify(body));
}

async function readBody(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > MAX_BODY_BYTES) {
      throw new Error('PAYLOAD_TOO_LARGE');
    }
    chunks.push(buf);
  }
  return Buffer.concat(chunks).toString('utf8');
}

function isValidPayload(value: unknown): value is EmailWebhookForwardPayload {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as Record<string, unknown>;
  if (candidate.type === 'ses_event' && candidate.event && typeof candidate.event === 'object') {
    const evt = candidate.event as Record<string, unknown>;
    return (
      typeof evt.eventType === 'string' &&
      VALID_SES_EVENT_TYPES.has(evt.eventType) &&
      typeof evt.messageId === 'string' &&
      evt.messageId.length > 0 &&
      (evt.merchantIdTag === undefined ||
        (typeof evt.merchantIdTag === 'string' && CAMPAIGN_ID_PATTERN.test(evt.merchantIdTag))) &&
      Array.isArray(evt.recipients) &&
      evt.recipients.every((item) => typeof item === 'string')
    );
  }
  if (
    candidate.type === 'unsubscribe' &&
    candidate.payload &&
    typeof candidate.payload === 'object'
  ) {
    const payload = candidate.payload as Record<string, unknown>;
    return (
      typeof payload.email === 'string' &&
      payload.email.length > 0 &&
      typeof payload.merchantId === 'string' &&
      payload.merchantId.length > 0 &&
      (payload.campaignId === undefined || typeof payload.campaignId === 'string')
    );
  }
  return false;
}

const CAMPAIGN_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function readCampaignTrigger(payload: unknown) {
  if (!payload || typeof payload !== 'object') return null;
  const candidate = payload as Record<string, unknown>;
  if (
    candidate.source !== 'api' ||
    typeof candidate.merchantId !== 'string' ||
    typeof candidate.campaignId !== 'string' ||
    !CAMPAIGN_ID_PATTERN.test(candidate.campaignId)
  ) {
    return null;
  }
  return { campaignId: candidate.campaignId, merchantId: candidate.merchantId };
}

interface EmailWebhookWorker {
  supabase: SupabaseClient;
  runCampaign?: (campaignId: string) => Promise<number>;
}

export interface EmailWebhookServerDeps {
  triggerSecret: string;
  workers: ReadonlyMap<string, EmailWebhookWorker>;
  handleSesEvent?: typeof processSesWebhookEvent;
  handleUnsubscribe?: typeof processEmailUnsubscribe;
}

export function createEmailWebhookServer(deps: EmailWebhookServerDeps): Server {
  const handleSesEvent = deps.handleSesEvent ?? processSesWebhookEvent;
  const handleUnsubscribe = deps.handleUnsubscribe ?? processEmailUnsubscribe;
  const runningCampaigns = new Set<string>();

  return createServer(async (req, res) => {
    const pathname = new URL(req.url ?? '/', 'http://127.0.0.1').pathname;
    const isTrigger = pathname.endsWith('/trigger');
    if (!isTrigger && !pathname.endsWith('/webhook')) {
      sendJson(res, 404, { error: 'Not found' });
      return;
    }
    if (req.method !== 'POST') {
      sendJson(res, 405, { error: 'Method not allowed' });
      return;
    }
    if (!isAuthorizedBearer(req.headers.authorization, deps.triggerSecret)) {
      sendJson(res, 401, { error: 'Unauthorized' });
      return;
    }

    let rawBody: string;
    try {
      rawBody = await readBody(req);
    } catch (error) {
      if (error instanceof Error && error.message === 'PAYLOAD_TOO_LARGE') {
        sendJson(res, 413, { error: 'Payload too large' });
        return;
      }
      sendJson(res, 400, { error: 'Failed to read request body' });
      return;
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(rawBody);
    } catch {
      sendJson(res, 400, { error: 'Invalid JSON payload' });
      return;
    }

    if (isTrigger) {
      const request = readCampaignTrigger(parsed);
      if (!request) {
        sendJson(res, 400, { error: 'Invalid campaign trigger' });
        return;
      }
      const merchantId = request.merchantId.toLowerCase();
      const runCampaign = deps.workers.get(merchantId)?.runCampaign;
      if (!runCampaign) {
        sendJson(res, 403, { error: 'Campaign is outside the worker merchant scope' });
        return;
      }
      if (!runningCampaigns.has(merchantId)) {
        runningCampaigns.add(merchantId);
        void Promise.resolve()
          .then(() => runCampaign(request.campaignId))
          .then((code) => {
            if (code !== 0) console.error('[Email Webhook Server] Campaign worker reported failures');
          })
          .catch(() => console.error('[Email Webhook Server] Campaign trigger failed'))
          .finally(() => { runningCampaigns.delete(merchantId); });
      }
      // The campaign was queued before the trigger. The timer also picks up
      // work accepted while this process is busy or restarted.
      sendJson(res, 202, { accepted: true });
      return;
    }

    if (!isValidPayload(parsed)) {
      sendJson(res, 400, { error: 'Invalid email webhook payload' });
      return;
    }

    try {
      if (parsed.type === 'ses_event') {
        const tag = parsed.event.merchantIdTag;
        const taggedWorker = tag ? deps.workers.get(tag.toLowerCase()) : undefined;
        const candidates = tag
          ? (taggedWorker ? [taggedWorker] : [])
          : deps.workers.values();
        // Older SES notifications may omit message tags. Only a worker with a
        // persisted message receipt can process one of those notifications.
        for (const worker of candidates) {
          const result = await handleSesEvent(worker.supabase, parsed.event);
          if (result.matchedDelivery) {
            sendJson(res, 200, { ok: true, ...result });
            return;
          }
        }
        sendJson(res, 503, {
          ok: false,
          matchedDelivery: false,
          retryable: true,
          error: 'Delivery context not yet available; retry later',
        });
        return;
      }
      const worker = deps.workers.get(parsed.payload.merchantId.toLowerCase());
      if (!worker) {
        sendJson(res, 503, { error: 'Email webhook worker unavailable' });
        return;
      }
      const result = await handleUnsubscribe(worker.supabase, parsed.payload);
      sendJson(res, 200, { ok: true, ...result });
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Webhook processing failed';
      console.error('[Email Webhook Server] Processing error:', message);
      sendJson(res, 500, { error: 'Webhook processing failed' });
    }
  });
}

function readAdditionalWorkerTokens(value?: string): string[] {
  if (!value?.trim()) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(value);
  } catch {
    throw new Error('Additional email webhook worker credentials must be a JSON array');
  }
  if (!Array.isArray(parsed) || !parsed.every((token) => typeof token === 'string' && token.trim())) {
    throw new Error('Additional email webhook worker credentials must be a JSON array of tokens');
  }
  return parsed;
}

const currentFile = process.argv[1]
  ? pathToFileURL(process.argv[1]).href
  : null;

if (import.meta.url === currentFile) {
  const triggerSecret = process.env.EMAIL_CAMPAIGN_WORKER_TRIGGER_SECRET?.trim();
  if (!triggerSecret) {
    console.error('EMAIL_CAMPAIGN_WORKER_TRIGGER_SECRET is required');
    process.exit(1);
  }
  const host = process.env.EMAIL_WEBHOOK_SERVER_HOST?.trim() || '127.0.0.1';
  const port = Number(process.env.EMAIL_WEBHOOK_SERVER_PORT || '8788');
  const workers = new Map<string, EmailWebhookWorker>();
  const tokens = [
    process.env.EMAIL_MARKETING_WORKER_TOKEN,
    ...readAdditionalWorkerTokens(process.env.EMAIL_MARKETING_WEBHOOK_WORKER_TOKENS),
  ];
  for (const token of tokens) {
    const { supabase, merchantId } = createEmailWorkerClient({
      ...process.env,
      EMAIL_MARKETING_WORKER_TOKEN: token,
    });
    const merchantKey = merchantId.toLowerCase();
    if (workers.has(merchantKey)) {
      throw new Error('Email webhook worker credentials contain a duplicate merchant');
    }
    workers.set(merchantKey, {
      supabase,
      runCampaign: (campaignId) =>
        runProcessEmailCampaignsCli({
          supabase,
          env: { ...process.env, EMAIL_CAMPAIGN_TRIGGER_ID: campaignId },
        }),
    });
  }
  const server = createEmailWebhookServer({ triggerSecret, workers });
  server.listen(port, host, () => {
    console.log(
      `[Email Webhook Server] Listening on http://${host}:${port}/webhook`
    );
  });
}
