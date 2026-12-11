import { type NextRequest, NextResponse } from 'next/server';
import { getAwsSesConfig } from '@/lib/aws-ses/config';
import { forwardVerifiedEmailWebhook } from '@/lib/aws-ses/forward-email-webhook';
import { verifyUnsubscribeToken } from '@/lib/aws-ses/unsubscribe-token';
import { escapeHtmlAttribute, escapeHtmlText } from '@/lib/sanitize';

function verifyRequestToken(request: NextRequest, fallbackToken = '') {
  const sesConfig = getAwsSesConfig();
  if (!sesConfig.unsubscribeSecret) {
    return {
      ok: false as const,
      response: NextResponse.json(
        { error: 'Unsubscribe secret is not configured' },
        { status: 503 }
      ),
    };
  }

  const token =
    new URL(request.url).searchParams.get('token') ?? fallbackToken ?? '';
  const verified = verifyUnsubscribeToken(token, sesConfig.unsubscribeSecret);
  if (!verified) {
    return {
      ok: false as const,
      response: NextResponse.json(
        { error: 'Invalid or expired unsubscribe token' },
        { status: 400 }
      ),
    };
  }

  return { ok: true as const, token, verified };
}

async function processUnsubscribe(request: NextRequest) {
  let bodyToken = '';
  const contentType = request.headers.get('content-type') ?? '';
  if (contentType.includes('application/x-www-form-urlencoded')) {
    const raw = await request.text();
    bodyToken = new URLSearchParams(raw).get('token') ?? '';
  }

  const tokenCheck = verifyRequestToken(request, bodyToken);
  if (!tokenCheck.ok) {
    return tokenCheck;
  }

  const { verified } = tokenCheck;
  const relay = await forwardVerifiedEmailWebhook({
    type: 'unsubscribe',
    payload: {
      email: verified.email,
      merchantId: verified.merchantId,
      ...(verified.campaignId ? { campaignId: verified.campaignId } : {}),
    },
  });

  if (!relay.forwarded) {
    console.error(
      '[Email Unsubscribe] Failed to forward verified unsubscribe request',
      {
        merchantId: verified.merchantId,
        reason: relay.reason,
        status: relay.status,
      }
    );
    return {
      ok: false as const,
      response: NextResponse.json(
        { error: 'Unsubscribe service temporarily unavailable' },
        { status: 503 }
      ),
    };
  }

  return { ok: true as const, verified };
}

export async function POST(request: NextRequest) {
  const result = await processUnsubscribe(request);
  if (!result.ok) {
    return result.response;
  }

  const accept = request.headers.get('accept') ?? '';
  if (accept.includes('text/html') && !accept.includes('application/json')) {
    const html = `<!DOCTYPE html>
<html lang="en">
<head><meta charset="UTF-8"><title>Unsubscribed</title></head>
<body style="font-family: system-ui, sans-serif; max-width: 480px; margin: 64px auto; padding: 0 20px; text-align: center; color: #0f172a;">
  <h1>You have been unsubscribed</h1>
  <p>${escapeHtmlText(result.verified.email)} will no longer receive marketing campaigns from this store.</p>
</body>
</html>`;
    return new NextResponse(html, {
      status: 200,
      headers: { 'Content-Type': 'text/html; charset=utf-8' },
    });
  }

  return NextResponse.json({
    success: true,
    email: result.verified.email,
    message: 'Unsubscribed successfully',
  });
}

export function GET(request: NextRequest) {
  const tokenCheck = verifyRequestToken(request);
  if (!tokenCheck.ok) {
    return tokenCheck.response;
  }

  const actionUrl = `/api/webhooks/email-unsubscribe?token=${encodeURIComponent(tokenCheck.token)}`;
  const html = `<!DOCTYPE html>
<html lang="en">
<head><meta charset="UTF-8"><title>Confirm Unsubscribe</title></head>
<body style="font-family: system-ui, sans-serif; max-width: 480px; margin: 64px auto; padding: 0 20px; text-align: center; color: #0f172a;">
  <h1>Unsubscribe from marketing emails?</h1>
  <p>Confirm below to stop receiving marketing campaigns at <strong>${escapeHtmlText(tokenCheck.verified.email)}</strong>.</p>
  <form method="POST" action="${escapeHtmlAttribute(actionUrl)}" style="margin-top: 24px;">
    <input type="hidden" name="token" value="${escapeHtmlAttribute(tokenCheck.token)}" />
    <button type="submit" style="background: #d62027; color: #ffffff; border: 0; border-radius: 999px; padding: 12px 24px; font-size: 15px; font-weight: 700; cursor: pointer;">Confirm Unsubscribe</button>
  </form>
</body>
</html>`;

  return new NextResponse(html, {
    status: 200,
    headers: { 'Content-Type': 'text/html; charset=utf-8' },
  });
}
