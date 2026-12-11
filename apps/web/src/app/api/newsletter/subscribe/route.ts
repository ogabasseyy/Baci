import { after, type NextRequest, NextResponse } from 'next/server';
import { sanitizeText } from '@/lib/sanitize-core';
import { createAnonClient } from '@/lib/supabase/anon';
import { verifyTurnstileToken } from '@/lib/turnstile';
import { sendEmail } from '@/lib/zeptomail';
import {
  syncZohoNewsletterSubscriber,
  syncZohoNewsletterUnsubscribe,
} from '@/lib/zoho-newsletter-subscription';
import { subscribeSchema, unsubscribeSchema } from '@/schemas/newsletter';
import { buildNewsletterWelcomeEmail } from './welcome-email';

async function runZohoNewsletterSync({
  email,
  merchantId,
  source,
}: {
  email: string;
  merchantId?: string | null;
  source: string;
}) {
  try {
    await syncZohoNewsletterSubscriber({ email, merchantId, source });
  } catch (err) {
    console.error('Zoho newsletter subscriber sync failed:', err);
  }
}

function scheduleZohoNewsletterSync(params: {
  email: string;
  merchantId?: string | null;
  source: string;
}) {
  after(async () => {
    await runZohoNewsletterSync(params);
  });
}

/**
 * POST /api/newsletter/subscribe
 * Subscribe an email to a merchant's newsletter
 */
export async function POST(request: NextRequest) {
  try {
    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json(
        { error: 'Invalid JSON in request body' },
        { status: 400 }
      );
    }
    const validation = subscribeSchema.safeParse(body);

    if (!validation.success) {
      return NextResponse.json(
        {
          error: 'Invalid request',
          details: validation.error.flatten().fieldErrors,
        },
        { status: 400 }
      );
    }

    const { email, merchantId, source, turnstileToken } = validation.data;
    const remoteIp =
      request.headers.get('cf-connecting-ip')?.trim() ||
      request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
      undefined;
    const turnstileCheck = await verifyTurnstileToken({
      token: turnstileToken,
      expectedAction: 'newsletter_subscribe',
      remoteIp,
    });
    if (!turnstileCheck.ok) {
      return NextResponse.json(
        { error: 'Bot verification failed. Please try again.' },
        { status: 403 }
      );
    }

    const normalizedEmail = email.toLowerCase().trim();
    const supabase = createAnonClient();

    const { data: subscribeResult, error: subscribeError } = await supabase.rpc(
      'subscribe_newsletter',
      {
        p_email: normalizedEmail,
        p_merchant_id: merchantId || null,
        p_source: source,
      }
    );

    if (subscribeError) {
      console.error('Newsletter subscription error:', subscribeError);
      return NextResponse.json(
        { error: 'Failed to subscribe. Please try again.' },
        { status: 500 }
      );
    }

    const validResults: string[] = [
      'already_subscribed',
      'resubscribed',
      'subscribed',
    ];
    if (!subscribeResult || !validResults.includes(subscribeResult as string)) {
      console.error('Unexpected subscribe_newsletter result:', subscribeResult);
      return NextResponse.json(
        { error: 'Internal server error' },
        { status: 500 }
      );
    }

    if (subscribeResult === 'already_subscribed') {
      return NextResponse.json({
        success: true,
        message: 'You are already subscribed.',
      });
    }

    if (subscribeResult === 'resubscribed') {
      scheduleZohoNewsletterSync({
        email: normalizedEmail,
        merchantId,
        source,
      });
      return NextResponse.json({
        success: true,
        message: 'Welcome back! You have been resubscribed.',
      });
    }

    let merchantName = 'Baci';
    if (merchantId) {
      const { data: merchant, error: merchantError } = await supabase
        .from('merchants')
        .select('business_name')
        .eq('id', merchantId)
        .single();
      if (merchantError) {
        console.warn('Could not fetch merchant name:', merchantError.message);
      }
      if (merchant?.business_name) {
        merchantName = sanitizeText(merchant.business_name);
      }
    }

    const welcome = buildNewsletterWelcomeEmail(merchantName);
    const response = NextResponse.json({
      success: true,
      message:
        'Successfully subscribed! Check your email for a welcome message.',
    });

    after(async () => {
      await Promise.all([
        sendEmail({
          to: normalizedEmail,
          subject: welcome.subject,
          htmlContent: welcome.htmlContent,
          textContent: welcome.textContent,
          emailType: 'newsletter',
          fromName: merchantName,
          merchantId: merchantId ?? null,
          auditContext: {
            merchantId: merchantId ?? null,
            metadata: { source },
          },
        }).catch((err) =>
          console.error('Newsletter welcome email error:', err)
        ),
        runZohoNewsletterSync({
          email: normalizedEmail,
          merchantId,
          source,
        }),
      ]);
    });

    return response;
  } catch (error) {
    console.error('Newsletter subscription error:', error);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}

/**
 * DELETE /api/newsletter/subscribe
 * Unsubscribe an email from a merchant's newsletter.
 */
export async function DELETE(request: NextRequest) {
  try {
    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json(
        { error: 'Invalid request body' },
        { status: 400 }
      );
    }

    const validation = unsubscribeSchema.safeParse(body);
    if (!validation.success) {
      return NextResponse.json(
        {
          error: 'Invalid request',
          details: validation.error.flatten().fieldErrors,
        },
        { status: 400 }
      );
    }

    const { email, merchantId } = validation.data;
    const normalizedEmail = email.toLowerCase().trim();
    const supabase = createAnonClient();

    const { error: unsubscribeError } = await supabase.rpc(
      'unsubscribe_newsletter',
      {
        p_email: normalizedEmail,
        p_merchant_id: merchantId || null,
      }
    );

    if (unsubscribeError) {
      console.error('Newsletter unsubscribe error:', unsubscribeError);
      return NextResponse.json(
        { error: 'Failed to unsubscribe. Please try again.' },
        { status: 500 }
      );
    }

    after(async () => {
      try {
        await syncZohoNewsletterUnsubscribe({
          email: normalizedEmail,
          merchantId,
        });
      } catch (err) {
        console.error('Zoho newsletter unsubscribe sync failed:', err);
      }
    });

    return NextResponse.json({
      success: true,
      message: 'You have been unsubscribed.',
    });
  } catch (error) {
    console.error('Newsletter unsubscribe error:', error);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}
