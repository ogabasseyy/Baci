import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const verifySnsMessageSignatureMock = vi.fn();
const forwardVerifiedEmailWebhookMock = vi.fn();
const getAwsSesConfigMock = vi.fn();

vi.mock('@/lib/aws-ses/config', () => ({
  getAwsSesConfig: () => getAwsSesConfigMock(),
}));

vi.mock('@/lib/aws-ses/forward-email-webhook', () => ({
  forwardVerifiedEmailWebhook: (...args: unknown[]) =>
    forwardVerifiedEmailWebhookMock(...args),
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
    forwardVerifiedEmailWebhookMock.mockResolvedValue({
      forwarded: true,
      status: 202,
    });
  });

  it('returns a retryable error when the signing certificate is unavailable', async () => {
    verifySnsMessageSignatureMock.mockRejectedValueOnce(
      new Error('certificate unavailable')
    );
    const response = await POST(
      makeSnsRequest({
        Type: 'Notification',
        MessageId: '1',
        TopicArn: TOPIC_ARN,
        Message: '{}',
        Timestamp: '2026-12-08T12:00:00Z',
        SignatureVersion: '2',
        Signature: 'sig',
        SigningCertURL: 'https://sns.eu-west-1.amazonaws.com/cert.pem',
      })
    );
    expect(response.status).toBe(503);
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

  it('forwards verified SES bounce notifications to the worker relay', async () => {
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
    expect(forwardVerifiedEmailWebhookMock).toHaveBeenCalledWith({
      type: 'ses_event',
      event: {
        eventType: 'Bounce',
        messageId: 'ses-1',
        recipients: ['bad@example.com'],
        isPermanent: true,
      },
    });
  });

  it('returns 503 so SNS retries when the webhook relay is unavailable', async () => {
    const errorSpy = vi
      .spyOn(console, 'error')
      .mockImplementation(() => undefined);
    forwardVerifiedEmailWebhookMock.mockResolvedValue({
      forwarded: false,
      reason: 'upstream_error',
      status: 502,
    });

    const res = await POST(
      makeSnsRequest({
        Type: 'Notification',
        MessageId: 'sns-retry',
        TopicArn: TOPIC_ARN,
        Message: JSON.stringify({
          eventType: 'Delivery',
          mail: { messageId: 'ses-1' },
          delivery: { recipients: ['ok@example.com'] },
        }),
        Timestamp: '2026-12-08T12:00:00Z',
        SignatureVersion: '2',
        Signature: 'valid',
        SigningCertURL:
          'https://sns.eu-west-1.amazonaws.com/SimpleNotificationService-1.pem',
      })
    );

    expect(res.status).toBe(503);
    expect(errorSpy).toHaveBeenCalled();
    errorSpy.mockRestore();
  });
});
