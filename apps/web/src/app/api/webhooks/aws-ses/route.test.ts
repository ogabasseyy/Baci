import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const verifySnsMessageSignatureMock = vi.fn();
const recordEmailSuppressionMock = vi.fn();
const getAwsSesConfigMock = vi.fn();

const state = {
  deliveryRow: {
    id: 'del-1',
    campaign_id: 'camp-1',
    merchant_id: 'merchant-1',
  } as Record<string, unknown> | null,
  transitionedRow: { id: 'del-1' } as Record<string, unknown> | null,
  rpcRow: {
    tenant_id: 'tenant-1',
    sent_count: 50,
    delivered_count: 45,
    bounce_count: 3,
    complaint_count: 0,
    unsubscribe_count: 0,
  } as Record<string, unknown> | null,
  deliveryUpdates: [] as unknown[],
  rpcCalls: [] as Array<{ fn: string; params: Record<string, unknown> }>,
  tenantUpdates: [] as unknown[],
};

vi.mock('@/env', () => ({
  getAwsSesConfig: () => getAwsSesConfigMock(),
}));

vi.mock('@/lib/aws-ses/sns-verifier', async () => {
  const actual = await vi.importActual<
    typeof import('@/lib/aws-ses/sns-verifier')
  >('@/lib/aws-ses/sns-verifier');
  return {
    ...actual,
    verifySnsMessageSignature: (...args: unknown[]) =>
      verifySnsMessageSignatureMock(...args),
  };
});

vi.mock('@/lib/email-suppression', () => ({
  recordEmailSuppression: (...args: unknown[]) =>
    recordEmailSuppressionMock(...args),
}));

vi.mock('@/lib/supabase/service', () => ({
  createServiceClient: () => ({
    from: (table: string) => {
      if (table === 'email_campaign_deliveries') {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: async () => ({
                data: state.deliveryRow,
                error: null,
              }),
            }),
          }),
          update: (values: unknown) => {
            state.deliveryUpdates.push(values);
            const transitionChain = {
              eq: () => transitionChain,
              neq: () => transitionChain,
              select: () => ({
                maybeSingle: async () => ({
                  data: state.transitionedRow,
                  error: null,
                }),
              }),
            };
            return transitionChain;
          },
        };
      }
      if (table === 'email_tenants') {
        return {
          update: (values: unknown) => ({
            eq: async () => {
              state.tenantUpdates.push(values);
              return { error: null };
            },
          }),
        };
      }
      throw new Error(`Unexpected table ${table}`);
    },
    rpc: (fn: string, params: Record<string, unknown>) => {
      state.rpcCalls.push({ fn, params });
      return {
        single: async () => ({
          data: state.rpcRow,
          error: null,
        }),
      };
    },
  }),
}));

import { POST } from './route';

const TOPIC_ARN = 'arn:aws:sns:eu-west-1:123456789012:baci-ses-events';

function makeSnsRequest(body: unknown) {
  return new NextRequest('http://localhost:3000/api/webhooks/aws-ses', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

describe('POST /api/webhooks/aws-ses', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getAwsSesConfigMock.mockReturnValue({
      region: 'eu-west-1',
      snsTopicArn: TOPIC_ARN,
      configured: true,
    });
    verifySnsMessageSignatureMock.mockResolvedValue(true);
    recordEmailSuppressionMock.mockResolvedValue({ recorded: true });
    state.deliveryRow = {
      id: 'del-1',
      campaign_id: 'camp-1',
      merchant_id: 'merchant-1',
    };
    state.transitionedRow = { id: 'del-1' };
    state.rpcRow = {
      tenant_id: 'tenant-1',
      sent_count: 50,
      delivered_count: 45,
      bounce_count: 3,
      complaint_count: 0,
      unsubscribe_count: 0,
    };
    state.deliveryUpdates = [];
    state.rpcCalls = [];
    state.tenantUpdates = [];
  });

  it('fails closed with 503 when AWS_SES_SNS_TOPIC_ARN is unset', async () => {
    getAwsSesConfigMock.mockReturnValue({
      region: 'eu-west-1',
      configured: false,
    });

    const res = await POST(makeSnsRequest({}));
    expect(res.status).toBe(503);
  });

  it('rejects mismatched TopicArn or invalid signature with 403', async () => {
    const wrongTopicRes = await POST(
      makeSnsRequest({
        Type: 'Notification',
        MessageId: '1',
        TopicArn: 'arn:aws:sns:eu-west-1:999:evil',
        Message: '{}',
        Timestamp: '2026-12-08T12:00:00Z',
        SignatureVersion: '2',
        Signature: 'sig',
        SigningCertURL:
          'https://sns.eu-west-1.amazonaws.com/SimpleNotificationService-1.pem',
      })
    );
    expect(wrongTopicRes.status).toBe(403);

    verifySnsMessageSignatureMock.mockResolvedValue(false);
    const badSigRes = await POST(
      makeSnsRequest({
        Type: 'Notification',
        MessageId: '1',
        TopicArn: TOPIC_ARN,
        Message: '{}',
        Timestamp: '2026-12-08T12:00:00Z',
        SignatureVersion: '2',
        Signature: 'bad',
        SigningCertURL:
          'https://sns.eu-west-1.amazonaws.com/SimpleNotificationService-1.pem',
      })
    );
    expect(badSigRes.status).toBe(403);
  });

  it('records permanent bounces, updates counters, and auto-pauses tenant above 5% bounce rate', async () => {
    const res = await POST(
      makeSnsRequest({
        Type: 'Notification',
        MessageId: 'sns-1',
        TopicArn: TOPIC_ARN,
        Message: JSON.stringify({
          eventType: 'Bounce',
          mail: { messageId: 'ses-1' },
          bounce: {
            bounceType: 'Permanent',
            bouncedRecipients: [{ emailAddress: 'bad@example.com' }],
          },
        }),
        Timestamp: '2026-12-08T12:00:00Z',
        SignatureVersion: '2',
        Signature: 'valid',
        SigningCertURL:
          'https://sns.eu-west-1.amazonaws.com/SimpleNotificationService-1.pem',
      })
    );

    expect(res.status).toBe(200);
    expect(recordEmailSuppressionMock).toHaveBeenCalledWith({
      email: 'bad@example.com',
      merchantId: 'merchant-1',
      reason: 'hard_bounce',
      source: 'aws_ses_sns',
    });
    expect(state.deliveryUpdates[0]).toMatchObject({ status: 'bounced' });
    expect(state.rpcCalls).toEqual([
      {
        fn: 'increment_email_campaign_counter',
        params: { p_campaign_id: 'camp-1', p_counter: 'bounce_count' },
      },
    ]);
    expect(state.tenantUpdates[0]).toMatchObject({
      reputation_status: 'paused',
    });
  });

  it('does not suppress unmatched SES bounces even when a forged merchant_id tag is present', async () => {
    state.deliveryRow = null;
    const warnSpy = vi
      .spyOn(console, 'warn')
      .mockImplementation(() => undefined);

    const res = await POST(
      makeSnsRequest({
        Type: 'Notification',
        MessageId: 'sns-unmatched',
        TopicArn: TOPIC_ARN,
        Message: JSON.stringify({
          eventType: 'Bounce',
          mail: {
            messageId: 'ses-test-only',
            tags: { merchant_id: ['forged-merchant-id'] },
          },
          bounce: {
            bounceType: 'Permanent',
            bouncedRecipients: [{ emailAddress: 'bad@example.com' }],
          },
        }),
        Timestamp: '2026-12-08T12:00:00Z',
        SignatureVersion: '2',
        Signature: 'valid',
        SigningCertURL:
          'https://sns.eu-west-1.amazonaws.com/SimpleNotificationService-1.pem',
      })
    );

    expect(res.status).toBe(200);
    expect(recordEmailSuppressionMock).not.toHaveBeenCalled();
    warnSpy.mockRestore();
  });

  it('skips counter increments when an SNS bounce redelivery is already recorded', async () => {
    state.transitionedRow = null;

    const res = await POST(
      makeSnsRequest({
        Type: 'Notification',
        MessageId: 'sns-retry',
        TopicArn: TOPIC_ARN,
        Message: JSON.stringify({
          eventType: 'Bounce',
          mail: { messageId: 'ses-1' },
          bounce: {
            bounceType: 'Permanent',
            bouncedRecipients: [{ emailAddress: 'bad@example.com' }],
          },
        }),
        Timestamp: '2026-12-08T12:00:00Z',
        SignatureVersion: '2',
        Signature: 'valid',
        SigningCertURL:
          'https://sns.eu-west-1.amazonaws.com/SimpleNotificationService-1.pem',
      })
    );

    expect(res.status).toBe(200);
    expect(state.rpcCalls).toHaveLength(0);
    expect(state.tenantUpdates).toHaveLength(0);
  });
});
