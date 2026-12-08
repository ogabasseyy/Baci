import { type NextRequest, NextResponse } from 'next/server';
import { getAwsSesConfig } from '@/env';
import { verifyUnsubscribeToken } from '@/lib/aws-ses/unsubscribe-token';
import { recordEmailSuppression } from '@/lib/email-suppression';
import { escapeHtmlText } from '@/lib/sanitize';
import { createServiceClient } from '@/lib/supabase/service';

async function processUnsubscribe(request: NextRequest) {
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

  const token = new URL(request.url).searchParams.get('token') ?? '';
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
    const { data: transitioned } = await supabase
      .from('email_campaign_deliveries')
      .update({ status: 'unsubscribed', updated_at: now })
      .eq('campaign_id', verified.campaignId)
      .eq('recipient_email', verified.email)
      .neq('status', 'unsubscribed')
      .select('id')
      .maybeSingle<{ id: string }>();

    if (transitioned) {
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

  return NextResponse.json({
    success: true,
    email: result.verified.email,
    message: 'Unsubscribed successfully',
  });
}

export async function GET(request: NextRequest) {
  const result = await processUnsubscribe(request);
  if (!result.ok) {
    return result.response;
  }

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
