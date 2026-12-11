import 'server-only';

import {
  getEmailCampaignWorkerTriggerSecret,
  getEmailCampaignWorkerTriggerUrl,
} from '@/lib/aws-ses/config';

const MAX_ERROR_BODY_PREVIEW_CHARS = 500;

export type EmailWebhookForwardPayload =
  | {
      type: 'ses_event';
      event: {
        eventType: 'Bounce' | 'Complaint' | 'Delivery';
        messageId: string;
        merchantIdTag?: string;
        recipients: string[];
        isPermanent?: boolean;
      };
    }
  | {
      type: 'unsubscribe';
      payload: {
        email: string;
        merchantId: string;
        campaignId?: string;
      };
    };

export type ForwardEmailWebhookResult =
  | { forwarded: true; status: number }
  | {
      forwarded: false;
      reason: 'not_configured' | 'upstream_error';
      status?: number;
      message?: string;
    };

function resolveWebhookUrl(triggerUrl: string): string {
  const parsed = new URL(triggerUrl);
  parsed.pathname = `${parsed.pathname.replace(/\/+$/, '')}/webhook`;
  return parsed.toString();
}

export async function forwardVerifiedEmailWebhook(
  body: EmailWebhookForwardPayload,
  fetchFn: typeof fetch = fetch
): Promise<ForwardEmailWebhookResult> {
  const triggerUrl = getEmailCampaignWorkerTriggerUrl();
  const triggerSecret = getEmailCampaignWorkerTriggerSecret();
  if (!triggerUrl || !triggerSecret) {
    return { forwarded: false, reason: 'not_configured' };
  }

  const response = await fetchFn(resolveWebhookUrl(triggerUrl), {
    method: 'POST',
    headers: {
      authorization: `Bearer ${triggerSecret}`,
      'content-type': 'application/json',
      'user-agent': 'baci-web-email-webhook-relay/1.0',
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(8000),
  });

  if (!response.ok) {
    let preview = '';
    try {
      const text = await response.text();
      preview = text.slice(0, MAX_ERROR_BODY_PREVIEW_CHARS);
    } catch {
      preview = '';
    }
    return {
      forwarded: false,
      reason: 'upstream_error',
      status: response.status,
      message: preview || `HTTP ${response.status}`,
    };
  }

  return { forwarded: true, status: response.status };
}
