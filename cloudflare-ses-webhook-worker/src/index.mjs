import { createVerify } from 'node:crypto';

const SNS_CERT_URL_RE =
  /^https:\/\/sns\.[a-z0-9-]+\.amazonaws\.com\/[^?#]+\.pem$/i;
const SNS_SUBSCRIBE_URL_RE = /^https:\/\/sns\.[a-z0-9-]+\.amazonaws\.com\//i;
const FORWARDED_EVENT_TYPES = new Set([
  'Bounce',
  'Complaint',
  'Delivery',
  'Reject',
]);
const certCache = new Map();

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function isValidSnsUrl(rawUrl, pattern) {
  if (typeof rawUrl !== 'string' || !pattern.test(rawUrl)) {
    return false;
  }
  try {
    const parsed = new URL(rawUrl);
    return (
      parsed.protocol === 'https:' &&
      !parsed.pathname.includes('..') &&
      !parsed.username &&
      !parsed.password
    );
  } catch {
    return false;
  }
}

function buildCanonicalSigningString(envelope) {
  const fields =
    envelope.Type === 'Notification'
      ? [
          ['Message', envelope.Message],
          ['MessageId', envelope.MessageId],
          ['Subject', envelope.Subject],
          ['Timestamp', envelope.Timestamp],
          ['TopicArn', envelope.TopicArn],
          ['Type', envelope.Type],
        ]
      : [
          ['Message', envelope.Message],
          ['MessageId', envelope.MessageId],
          ['SubscribeURL', envelope.SubscribeURL],
          ['Timestamp', envelope.Timestamp],
          ['Token', envelope.Token],
          ['TopicArn', envelope.TopicArn],
          ['Type', envelope.Type],
        ];

  let out = '';
  for (const [key, value] of fields) {
    if (typeof value === 'string') {
      out += `${key}\n${value}\n`;
    }
  }
  return out;
}

async function fetchSigningCertPem(certUrl) {
  if (certCache.has(certUrl)) {
    return certCache.get(certUrl);
  }
  const response = await fetch(certUrl, {
    method: 'GET',
    redirect: 'error',
    signal: AbortSignal.timeout(5000),
  });
  if (!response.ok) {
    throw new Error(
      `Failed to fetch SNS signing cert: HTTP ${response.status}`
    );
  }
  const pem = await response.text();
  certCache.set(certUrl, pem);
  return pem;
}

async function verifySnsEnvelope(envelope) {
  if (!isValidSnsUrl(envelope.SigningCertURL, SNS_CERT_URL_RE)) {
    return false;
  }
  if (envelope.SignatureVersion !== '2') {
    return false;
  }

  const pem = await fetchSigningCertPem(envelope.SigningCertURL);
  try {
    const verifier = createVerify('RSA-SHA256');
    verifier.update(buildCanonicalSigningString(envelope), 'utf8');
    verifier.end();
    return verifier.verify(pem, envelope.Signature, 'base64');
  } catch {
    return false;
  }
}

function hasRequiredEnvelopeFields(envelope) {
  return (
    envelope &&
    typeof envelope === 'object' &&
    typeof envelope.Type === 'string' &&
    typeof envelope.TopicArn === 'string' &&
    typeof envelope.Signature === 'string' &&
    typeof envelope.SignatureVersion === 'string' &&
    typeof envelope.SigningCertURL === 'string' &&
    typeof envelope.MessageId === 'string' &&
    typeof envelope.Timestamp === 'string' &&
    typeof envelope.Message === 'string'
  );
}

export default {
  async fetch(request, env) {
    if (request.method !== 'POST') {
      return jsonResponse({ error: 'Method not allowed' }, 405);
    }

    const rawBody = await request.text();
    let envelope;
    try {
      envelope = JSON.parse(rawBody);
    } catch {
      return jsonResponse({ error: 'Invalid JSON payload' }, 400);
    }

    if (!hasRequiredEnvelopeFields(envelope)) {
      return jsonResponse({ error: 'Invalid SNS message envelope' }, 400);
    }

    if (
      !env.EXPECTED_SNS_TOPIC_ARN ||
      envelope.TopicArn !== env.EXPECTED_SNS_TOPIC_ARN
    ) {
      return jsonResponse({ error: 'Unexpected SNS TopicArn' }, 403);
    }

    let isSignatureValid;
    try {
      isSignatureValid = await verifySnsEnvelope(envelope);
    } catch {
      return jsonResponse({ error: 'SNS signing certificate unavailable' }, 503);
    }
    if (!isSignatureValid) {
      return jsonResponse({ error: 'Invalid SNS message signature' }, 403);
    }

    if (envelope.Type === 'SubscriptionConfirmation') {
      if (!isValidSnsUrl(envelope.SubscribeURL, SNS_SUBSCRIBE_URL_RE)) {
        return jsonResponse({ error: 'Invalid SubscribeURL' }, 400);
      }
      const confirmResponse = await fetch(envelope.SubscribeURL, {
        method: 'GET',
        signal: AbortSignal.timeout(5000),
      });
      if (!confirmResponse.ok) {
        return jsonResponse(
          { error: 'Failed to confirm SNS subscription' },
          502
        );
      }
      return jsonResponse({ confirmed: true });
    }

    if (envelope.Type !== 'Notification') {
      return jsonResponse({ ignored: true, type: envelope.Type });
    }

    let eventPayload;
    try {
      eventPayload = JSON.parse(envelope.Message);
    } catch {
      return jsonResponse({ dropped: true, reason: 'non_json_message' });
    }

    const eventType =
      eventPayload?.eventType ?? eventPayload?.notificationType ?? null;
    if (
      typeof eventType !== 'string' ||
      !FORWARDED_EVENT_TYPES.has(eventType)
    ) {
      return jsonResponse({ dropped: true, eventType });
    }

    if (!env.BACI_WEBHOOK_URL) {
      return jsonResponse({ error: 'BACI_WEBHOOK_URL not configured' }, 500);
    }

    const forwardHeaders = new Headers({
      'content-type': 'application/json',
    });
    for (const [key, value] of request.headers.entries()) {
      if (key.toLowerCase().startsWith('x-amz-sns-')) {
        forwardHeaders.set(key, value);
      }
    }

    try {
      const upstream = await fetch(env.BACI_WEBHOOK_URL, {
        method: 'POST',
        headers: forwardHeaders,
        body: rawBody,
        signal: AbortSignal.timeout(10000),
      });
      if (!upstream.ok) {
        return jsonResponse(
          { error: 'Upstream webhook error', status: upstream.status },
          502
        );
      }
      return jsonResponse({ forwarded: true, eventType });
    } catch {
      return jsonResponse({ error: 'Upstream webhook request failed' }, 502);
    }
  },
};
