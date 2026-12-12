import assert from 'node:assert/strict';
import { createSign, generateKeyPairSync } from 'node:crypto';
import { afterEach, describe, it } from 'node:test';
import worker from './index.mjs';

const { privateKey, publicKey } = generateKeyPairSync('rsa', {
  modulusLength: 2048,
});
const PUBLIC_KEY_PEM = publicKey
  .export({ type: 'spki', format: 'pem' })
  .toString();
const EXPECTED_TOPIC_ARN = 'arn:aws:sns:eu-west-1:123456789012:baci-ses-events';
const CERT_URL =
  'https://sns.eu-west-1.amazonaws.com/SimpleNotificationService-test.pem';

const originalFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = originalFetch;
});

function signNotification(envelope) {
  const canonical =
    `Message\n${envelope.Message}\n` +
    `MessageId\n${envelope.MessageId}\n` +
    `Timestamp\n${envelope.Timestamp}\n` +
    `TopicArn\n${envelope.TopicArn}\n` +
    `Type\n${envelope.Type}\n`;
  const signer = createSign('RSA-SHA256');
  signer.update(canonical, 'utf8');
  signer.end();
  return signer.sign(privateKey, 'base64');
}

function makeSignedNotification(messageObj, overrides = {}) {
  const envelope = {
    Type: 'Notification',
    MessageId: 'msg-1',
    TopicArn: EXPECTED_TOPIC_ARN,
    Message: JSON.stringify(messageObj),
    Timestamp: '2026-12-11T12:00:00.000Z',
    SignatureVersion: '2',
    SigningCertURL: CERT_URL,
    ...overrides,
  };
  envelope.Signature = signNotification(envelope);
  return envelope;
}

describe('cloudflare-ses-webhook-worker', () => {
  it('verifies SNS signature and forwards Delivery/Bounce notifications upstream', async () => {
    const forwardedRequests = [];
    globalThis.fetch = (url, init) => {
      if (String(url) === CERT_URL) {
        return Promise.resolve(new Response(PUBLIC_KEY_PEM, { status: 200 }));
      }
      forwardedRequests.push({ url: String(url), init });
      return Promise.resolve(
        new Response(JSON.stringify({ ok: true }), { status: 200 })
      );
    };

    const envelope = makeSignedNotification({
      eventType: 'Delivery',
      mail: { messageId: 'ses-1' },
    });

    const response = await worker.fetch(
      new Request('https://ses-webhook.usebaci.com/', {
        method: 'POST',
        headers: {
          'content-type': 'text/plain; charset=UTF-8',
          'x-amz-sns-message-type': 'Notification',
        },
        body: JSON.stringify(envelope),
      }),
      {
        EXPECTED_SNS_TOPIC_ARN: EXPECTED_TOPIC_ARN,
        BACI_WEBHOOK_URL: 'https://usebaci.com/api/webhooks/aws-ses',
      }
    );

    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), {
      forwarded: true,
      eventType: 'Delivery',
    });
    assert.equal(forwardedRequests.length, 1);
    assert.equal(forwardedRequests[0].init.headers.get('content-type'), 'application/json');
    assert.equal(forwardedRequests[0].init.body, JSON.stringify(envelope));
    assert.equal(
      forwardedRequests[0].url,
      'https://usebaci.com/api/webhooks/aws-ses'
    );
  });

  it('allows SNS to retry when the signing certificate is temporarily unavailable', async () => {
    const envelope = makeSignedNotification(
      { eventType: 'Bounce' },
      { SigningCertURL: 'https://sns.eu-west-1.amazonaws.com/unavailable-test.pem' }
    );
    globalThis.fetch = async () => new Response('unavailable', { status: 503 });
    const response = await worker.fetch(
      new Request('https://ses-webhook.usebaci.com/', {
        method: 'POST',
        body: JSON.stringify(envelope),
      }),
      { EXPECTED_SNS_TOPIC_ARN: EXPECTED_TOPIC_ARN }
    );
    assert.equal(response.status, 503);
  });

  it('rejects non-POST methods, wrong TopicArn, invalid signatures, and upstream errors', async () => {
    const methodRes = await worker.fetch(
      new Request('https://ses-webhook.usebaci.com/', { method: 'GET' }),
      { EXPECTED_SNS_TOPIC_ARN: EXPECTED_TOPIC_ARN }
    );
    assert.equal(methodRes.status, 405);

    const wrongTopicEnvelope = makeSignedNotification(
      { eventType: 'Bounce' },
      { TopicArn: 'arn:aws:sns:eu-west-1:999999999999:other' }
    );
    const wrongTopicRes = await worker.fetch(
      new Request('https://ses-webhook.usebaci.com/', {
        method: 'POST',
        body: JSON.stringify(wrongTopicEnvelope),
      }),
      { EXPECTED_SNS_TOPIC_ARN: EXPECTED_TOPIC_ARN }
    );
    assert.equal(wrongTopicRes.status, 403);

    globalThis.fetch = (url) => {
      if (String(url) === CERT_URL) {
        return Promise.resolve(new Response(PUBLIC_KEY_PEM, { status: 200 }));
      }
      return Promise.resolve(new Response('upstream error', { status: 500 }));
    };

    const tampered = makeSignedNotification({ eventType: 'Bounce' });
    tampered.Signature = Buffer.from('invalid-signature').toString('base64');
    const badSigRes = await worker.fetch(
      new Request('https://ses-webhook.usebaci.com/', {
        method: 'POST',
        body: JSON.stringify(tampered),
      }),
      {
        EXPECTED_SNS_TOPIC_ARN: EXPECTED_TOPIC_ARN,
        BACI_WEBHOOK_URL: 'https://usebaci.com/api/webhooks/aws-ses',
      }
    );
    assert.equal(badSigRes.status, 403);

    const validBounce = makeSignedNotification({ eventType: 'Bounce' });
    const upstreamFailRes = await worker.fetch(
      new Request('https://ses-webhook.usebaci.com/', {
        method: 'POST',
        body: JSON.stringify(validBounce),
      }),
      {
        EXPECTED_SNS_TOPIC_ARN: EXPECTED_TOPIC_ARN,
        BACI_WEBHOOK_URL: 'https://usebaci.com/api/webhooks/aws-ses',
      }
    );
    assert.equal(upstreamFailRes.status, 502);
  });
});
