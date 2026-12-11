import { type NextRequest, NextResponse } from 'next/server';
import { getAwsSesConfig } from '@/lib/aws-ses/config';
import { forwardVerifiedEmailWebhook } from '@/lib/aws-ses/forward-email-webhook';
import { parseSesNotificationPayload } from '@/lib/aws-ses/ses-notification';
import {
  isValidSnsSubscribeUrl,
  snsEnvelopeSchema,
  verifySnsMessageSignature,
} from '@/lib/aws-ses/sns-verifier';

export async function POST(request: NextRequest) {
  const sesConfig = getAwsSesConfig();
  if (!sesConfig.snsTopicArn) {
    return NextResponse.json(
      { error: 'AWS SES SNS topic is not configured' },
      { status: 503 }
    );
  }

  const rawBody = await request.text();
  let jsonPayload: unknown;
  try {
    jsonPayload = JSON.parse(rawBody);
  } catch {
    return NextResponse.json(
      { error: 'Invalid JSON payload' },
      { status: 400 }
    );
  }

  const parsedEnvelope = snsEnvelopeSchema.safeParse(jsonPayload);
  if (!parsedEnvelope.success) {
    return NextResponse.json(
      { error: 'Invalid SNS message envelope' },
      { status: 400 }
    );
  }

  const envelope = parsedEnvelope.data;
  if (envelope.TopicArn !== sesConfig.snsTopicArn) {
    return NextResponse.json(
      { error: 'Unexpected SNS TopicArn' },
      { status: 403 }
    );
  }

  let validSignature: boolean;
  try {
    validSignature = await verifySnsMessageSignature(envelope);
  } catch {
    return NextResponse.json(
      { error: 'SNS signing certificate unavailable' },
      { status: 503 }
    );
  }
  if (!validSignature) {
    return NextResponse.json(
      { error: 'Invalid SNS message signature' },
      { status: 403 }
    );
  }

  if (envelope.Type === 'SubscriptionConfirmation') {
    if (
      !envelope.SubscribeURL ||
      !isValidSnsSubscribeUrl(envelope.SubscribeURL)
    ) {
      return NextResponse.json(
        { error: 'Invalid SNS SubscribeURL' },
        { status: 400 }
      );
    }

    const confirmResponse = await fetch(envelope.SubscribeURL, {
      method: 'GET',
      signal: AbortSignal.timeout(5000),
    });
    if (!confirmResponse.ok) {
      return NextResponse.json(
        { error: 'Failed to confirm SNS subscription' },
        { status: 502 }
      );
    }
    return NextResponse.json({ confirmed: true });
  }

  if (envelope.Type !== 'Notification') {
    return NextResponse.json({ ignored: true });
  }

  const sesEvent = parseSesNotificationPayload(envelope.Message);
  if (!sesEvent) {
    return NextResponse.json({ ignored: true });
  }

  const relay = await forwardVerifiedEmailWebhook({
    type: 'ses_event',
    event: sesEvent,
  });

  if (!relay.forwarded) {
    console.error('[AWS SES Webhook] Failed to forward verified SES event', {
      eventType: sesEvent.eventType,
      reason: relay.reason,
      status: relay.status,
    });
    return NextResponse.json(
      { error: 'Email webhook worker unavailable' },
      { status: 503 }
    );
  }

  return NextResponse.json({ processed: true, eventType: sesEvent.eventType });
}
