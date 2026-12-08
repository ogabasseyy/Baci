import crypto from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import {
  buildSnsSigningString,
  isValidSnsCertUrl,
  parseSesNotificationPayload,
  type SnsEnvelope,
  verifySnsMessageSignature,
} from './sns-verifier';

describe('sns-verifier', () => {
  it('allows only HTTPS SNS amazonaws.com .pem URLs', () => {
    expect(
      isValidSnsCertUrl(
        'https://sns.eu-west-1.amazonaws.com/SimpleNotificationService-123.pem'
      )
    ).toBe(true);
    expect(
      isValidSnsCertUrl('http://sns.eu-west-1.amazonaws.com/cert.pem')
    ).toBe(false);
    expect(
      isValidSnsCertUrl(
        'https://evil.example.com/sns.eu-west-1.amazonaws.com.pem'
      )
    ).toBe(false);
    expect(
      isValidSnsCertUrl('https://sns.eu-west-1.amazonaws.com/not-a-pem.txt')
    ).toBe(false);
  });

  it('verifies a real RSA-SHA256 signed SNS Notification and rejects tampered payloads', async () => {
    const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', {
      modulusLength: 2048,
      publicKeyEncoding: { type: 'spki', format: 'pem' },
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    });

    const envelope: SnsEnvelope = {
      Type: 'Notification',
      MessageId: 'sns-msg-1',
      TopicArn: 'arn:aws:sns:eu-west-1:123456789012:baci-ses-events',
      Subject: 'Amazon SES Email Event Notification',
      Message: JSON.stringify({
        eventType: 'Bounce',
        mail: { messageId: 'ses-1' },
        bounce: {
          bounceType: 'Permanent',
          bouncedRecipients: [{ emailAddress: 'bad@example.com' }],
        },
      }),
      Timestamp: '2026-12-08T12:00:00.000Z',
      SignatureVersion: '2',
      Signature: '',
      SigningCertURL:
        'https://sns.eu-west-1.amazonaws.com/SimpleNotificationService-test.pem',
    };

    const signer = crypto.createSign('RSA-SHA256');
    signer.update(buildSnsSigningString(envelope), 'utf8');
    signer.end();
    envelope.Signature = signer.sign(privateKey, 'base64');

    const fetchCertImpl = vi
      .fn()
      .mockResolvedValue(new Response(publicKey, { status: 200 }));

    await expect(
      verifySnsMessageSignature(envelope, { fetchCertImpl })
    ).resolves.toBe(true);

    await expect(
      verifySnsMessageSignature(
        { ...envelope, Message: '{"tampered":true}' },
        { fetchCertImpl }
      )
    ).resolves.toBe(false);
  });

  it('parses SES Bounce, Complaint, and Delivery notifications', () => {
    const bounce = parseSesNotificationPayload(
      JSON.stringify({
        eventType: 'Bounce',
        mail: {
          messageId: 'ses-b-1',
          tags: { merchant_id: ['3bc72679-c0f7-4db4-9054-6a4a4a95a498'] },
        },
        bounce: {
          bounceType: 'Permanent',
          bouncedRecipients: [{ emailAddress: 'Hard@Example.com' }],
        },
      })
    );
    expect(bounce).toEqual({
      eventType: 'Bounce',
      messageId: 'ses-b-1',
      merchantIdTag: '3bc72679-c0f7-4db4-9054-6a4a4a95a498',
      isPermanent: true,
      recipients: ['hard@example.com'],
    });

    const complaint = parseSesNotificationPayload(
      JSON.stringify({
        notificationType: 'Complaint',
        mail: { messageId: 'ses-c-1' },
        complaint: {
          complainedRecipients: [{ emailAddress: 'Spam@Example.com' }],
        },
      })
    );
    expect(complaint).toEqual({
      eventType: 'Complaint',
      messageId: 'ses-c-1',
      recipients: ['spam@example.com'],
    });

    const delivery = parseSesNotificationPayload(
      JSON.stringify({
        eventType: 'Delivery',
        mail: { messageId: 'ses-d-1' },
        delivery: { recipients: ['Ok@Example.com'] },
      })
    );
    expect(delivery).toEqual({
      eventType: 'Delivery',
      messageId: 'ses-d-1',
      recipients: ['ok@example.com'],
    });
  });
});
