import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const authenticateApiRequestMock = vi.fn();
const getUserAccessMock = vi.fn();
const hasPermissionMock = vi.fn();
const checkCsrfProtectionMock = vi.fn();
const getAwsSesConfigMock = vi.fn();
const dispatchEmailCampaignMock = vi.fn();
const queueEmailCampaignForWorkerMock = vi.fn();
const triggerEmailCampaignWorkerMock = vi.fn();

vi.mock('@/lib/aws-ses/config', () => ({
  getAwsSesConfig: () => getAwsSesConfigMock(),
}));

vi.mock('@/lib/api-auth', () => ({
  authenticateApiRequest: (...args: unknown[]) =>
    authenticateApiRequestMock(...args),
  getUserAccess: (...args: unknown[]) => getUserAccessMock(...args),
  hasPermission: (...args: unknown[]) => hasPermissionMock(...args),
}));

vi.mock('@/lib/csrf', () => ({
  checkCsrfProtection: (...args: unknown[]) => checkCsrfProtectionMock(...args),
}));

vi.mock('@/lib/logger', () => ({
  logger: {
    warn: vi.fn(),
    info: vi.fn(),
    error: vi.fn(),
  },
}));

vi.mock('@/lib/aws-ses/campaign-dispatcher', () => ({
  dispatchEmailCampaign: (...args: unknown[]) =>
    dispatchEmailCampaignMock(...args),
  queueEmailCampaignForWorker: (...args: unknown[]) =>
    queueEmailCampaignForWorkerMock(...args),
}));

vi.mock('@/lib/aws-ses/trigger-email-campaign-worker', () => ({
  triggerEmailCampaignWorker: (...args: unknown[]) =>
    triggerEmailCampaignWorkerMock(...args),
}));

import { POST } from './route';

const CAMPAIGN_ID = '11111111-1111-4111-8111-111111111111';

describe('POST /api/merchant/email-campaigns/[id]/send', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });
  beforeEach(() => {
    vi.clearAllMocks();
    authenticateApiRequestMock.mockResolvedValue({
      user: { id: 'user-1' },
      supabase: {},
    });
    checkCsrfProtectionMock.mockResolvedValue({ valid: true });
    getUserAccessMock.mockResolvedValue({ merchantId: 'merchant-1' });
    hasPermissionMock.mockReturnValue(true);
    getAwsSesConfigMock.mockReturnValue({
      region: 'eu-west-1',
      accessKeyId: 'AKIA',
      secretAccessKey: 'SECRET',
      configured: true,
    });
    dispatchEmailCampaignMock.mockResolvedValue({
      mode: 'test',
      campaignId: CAMPAIGN_ID,
      attempted: 1,
      sent: 1,
      failed: 0,
      remainingEligible: 0,
      status: 'draft',
    });
    queueEmailCampaignForWorkerMock.mockResolvedValue({
      mode: 'queued',
      campaignId: CAMPAIGN_ID,
      attempted: 0,
      sent: 0,
      failed: 0,
      remainingEligible: 250,
      status: 'sending',
    });
    triggerEmailCampaignWorkerMock.mockResolvedValue({
      triggered: true,
      status: 202,
    });
  });

  it('allows the designated merchant to queue without web AWS keys', async () => {
    vi.stubEnv('EMAIL_CAMPAIGN_WORKER_MERCHANT_ID', 'merchant-1');
    getAwsSesConfigMock.mockReturnValue({
      region: 'eu-west-1',
      configured: false,
    });

    const res = await POST(
      new NextRequest(
        `http://localhost:3000/api/merchant/email-campaigns/${CAMPAIGN_ID}/send`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({}),
        }
      ),
      { params: Promise.resolve({ id: CAMPAIGN_ID }) }
    );
    const json = await res.json();

    expect(res.status).toBe(202);
    expect(json.queued).toBe(true);
    expect(dispatchEmailCampaignMock).not.toHaveBeenCalled();
  });

  it('returns 503 when AWS SES credentials are not configured', async () => {
    vi.stubEnv('EMAIL_CAMPAIGN_WORKER_MERCHANT_ID', 'other-merchant');
    getAwsSesConfigMock.mockReturnValue({
      region: 'eu-west-1',
      configured: false,
    });

    const res = await POST(
      new NextRequest(
        `http://localhost:3000/api/merchant/email-campaigns/${CAMPAIGN_ID}/send`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({}),
        }
      ),
      { params: Promise.resolve({ id: CAMPAIGN_ID }) }
    );
    const json = await res.json();

    expect(res.status).toBe(503);
    expect(json.code).toBe('ses_not_configured');
  });

  it('keeps direct tests blocked for a worker-only merchant', async () => {
    vi.stubEnv('EMAIL_CAMPAIGN_WORKER_MERCHANT_ID', 'merchant-1');
    getAwsSesConfigMock.mockReturnValue({
      region: 'eu-west-1',
      configured: false,
    });

    const res = await POST(
      new NextRequest(
        `http://localhost:3000/api/merchant/email-campaigns/${CAMPAIGN_ID}/send`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            testEmail: 'success@simulator.amazonses.com',
          }),
        }
      ),
      { params: Promise.resolve({ id: CAMPAIGN_ID }) }
    );
    const json = await res.json();

    expect(res.status).toBe(503);
    expect(json.code).toBe('ses_not_configured');
  });

  it('dispatches a synchronous test email when testEmail is provided', async () => {
    const res = await POST(
      new NextRequest(
        `http://localhost:3000/api/merchant/email-campaigns/${CAMPAIGN_ID}/send`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ testEmail: 'boss@ogabassey.com' }),
        }
      ),
      { params: Promise.resolve({ id: CAMPAIGN_ID }) }
    );
    const json = await res.json();

    expect(res.status).toBe(200);
    expect(json.summary.sent).toBe(1);
    expect(dispatchEmailCampaignMock).toHaveBeenCalledWith(
      expect.objectContaining({
        campaignId: CAMPAIGN_ID,
        merchantId: 'merchant-1',
        testEmail: 'boss@ogabassey.com',
      })
    );
    expect(queueEmailCampaignForWorkerMock).not.toHaveBeenCalled();
  });

  it('queues full campaign delivery and triggers the background worker', async () => {
    const res = await POST(
      new NextRequest(
        `http://localhost:3000/api/merchant/email-campaigns/${CAMPAIGN_ID}/send`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({}),
        }
      ),
      { params: Promise.resolve({ id: CAMPAIGN_ID }) }
    );
    const json = await res.json();

    expect(res.status).toBe(202);
    expect(json).toEqual({
      queued: true,
      triggered: true,
      summary: expect.objectContaining({
        mode: 'queued',
        remainingEligible: 250,
      }),
    });
    expect(dispatchEmailCampaignMock).not.toHaveBeenCalled();
    expect(triggerEmailCampaignWorkerMock).toHaveBeenCalledWith({
      campaignId: CAMPAIGN_ID,
      merchantId: 'merchant-1',
      source: 'api',
    });
  });

  it('still returns 202 queued when worker trigger falls back to cron sweep', async () => {
    triggerEmailCampaignWorkerMock.mockRejectedValue(
      new Error('worker offline')
    );

    const res = await POST(
      new NextRequest(
        `http://localhost:3000/api/merchant/email-campaigns/${CAMPAIGN_ID}/send`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({}),
        }
      ),
      { params: Promise.resolve({ id: CAMPAIGN_ID }) }
    );
    const json = await res.json();

    expect(res.status).toBe(202);
    expect(json.queued).toBe(true);
    expect(json.triggered).toBe(false);
  });
});
