import crypto from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import {
  buildSnsSigningString,
  isValidSnsCertUrl,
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
    const canonical =
      `Message\n${envelope.Message}\nMessageId\n${envelope.MessageId}\n` +
      `Subject\n${envelope.Subject}\nTimestamp\n${envelope.Timestamp}\n` +
      `TopicArn\n${envelope.TopicArn}\nType\n${envelope.Type}\n`;
    expect(buildSnsSigningString(envelope)).toBe(canonical);
    signer.update(canonical, 'utf8');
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
});
