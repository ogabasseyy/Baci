import { type NextRequest, NextResponse } from 'next/server';
import { getAwsSesConfig } from '@/env';
import { verifyUnsubscribeToken } from '@/lib/aws-ses/unsubscribe-token';
import { recordEmailSuppression } from '@/lib/email-suppression';
import { escapeHtmlAttribute, escapeHtmlText } from '@/lib/sanitize';
import { createServiceClient } from '@/lib/supabase/service';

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

  await recordEmailSuppression({
    email: verified.email,
    merchantId: verified.merchantId,
    reason: 'unsubscribed',
    source: 'one_click_unsubscribe',
  });

  const supabase = createServiceClient();
  const now = new Date().toISOString();

  await supabase
    .from('newsletter_subscribers')
    .update({
      status: 'unsubscribed',
      unsubscribed_at: now,
      updated_at: now,
    })
    .eq('email', verified.email)
    .eq('merchant_id', verified.merchantId);

  if (verified.campaignId) {
    const { data: transitioned, error: deliveryError } = await supabase
      .from('email_campaign_deliveries')
      .update({ status: 'suppressed', updated_at: now })
      .eq('campaign_id', verified.campaignId)
      .eq('recipient_email', verified.email)
      .in('status', ['sent', 'delivered'])
      .select('id')
      .maybeSingle<{ id: string }>();

    if (deliveryError) {
      console.error(
        '[Email Unsubscribe] Failed to update campaign delivery status',
        { campaignId: verified.campaignId, error: deliveryError.message }
      );
    } else if (transitioned) {
      await supabase
        .rpc('increment_email_campaign_counter', {
          p_campaign_id: verified.campaignId,
          p_counter: 'unsubscribe_count',
        })
        .single();
    }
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
