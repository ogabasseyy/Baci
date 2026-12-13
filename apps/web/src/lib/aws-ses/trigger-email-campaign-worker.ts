import 'server-only';

import {
  getEmailCampaignWorkerTriggerSecret,
  getEmailCampaignWorkerTriggerUrl,
} from '@/lib/aws-ses/config';

const MAX_ERROR_BODY_PREVIEW_CHARS = 500;

interface TriggerEmailCampaignWorkerArgs {
  campaignId: string;
  merchantId: string;
  source: 'api';
  fetchFn?: typeof fetch;
}

export type TriggerEmailCampaignWorkerResult =
  | { triggered: false; reason: 'not_configured' }
  | { triggered: true; status: number };

async function readResponsePreview(response: Response): Promise<string | null> {
  try {
    const text = await response.text();
    if (!text) return null;
    return text.length > MAX_ERROR_BODY_PREVIEW_CHARS
      ? `${text.slice(0, MAX_ERROR_BODY_PREVIEW_CHARS)}...`
      : text;
  } catch {
    return null;
  }
}

export async function triggerEmailCampaignWorker({
  campaignId,
  merchantId,
  source,
  fetchFn = fetch,
}: TriggerEmailCampaignWorkerArgs): Promise<TriggerEmailCampaignWorkerResult> {
  const triggerUrl = getEmailCampaignWorkerTriggerUrl();
  const triggerSecret = getEmailCampaignWorkerTriggerSecret();
  if (!triggerUrl || !triggerSecret) {
    return { triggered: false, reason: 'not_configured' };
  }

  const response = await fetchFn(triggerUrl, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${triggerSecret}`,
      'content-type': 'application/json',
      'user-agent': 'baci-web-email-campaign-trigger/1.0',
    },
    body: JSON.stringify({ campaignId, merchantId, source }),
    signal: AbortSignal.timeout(5000),
  });

  if (response.status !== 202) {
    const statusText = response.statusText ? ` ${response.statusText}` : '';
    const bodyPreview = await readResponsePreview(response);
    const bodyText = bodyPreview ? `: ${bodyPreview}` : '';
    throw new Error(
      `Email campaign worker trigger failed with HTTP ${response.status}${statusText}${bodyText}; expected 202 Accepted`
    );
  }

  return { triggered: true, status: 202 };
}
