import { type NextRequest, NextResponse } from 'next/server';
import { getAwsSesConfig } from '@/env';
import {
  authenticateApiRequest,
  getUserAccess,
  hasPermission,
} from '@/lib/api-auth';
import {
  EMAIL_CAMPAIGN_SELECT,
  EMAIL_TENANT_SELECT,
  type EmailCampaignRow,
  type EmailTenantRow,
} from '@/lib/aws-ses/campaign-dispatcher';
import { checkCsrfProtection } from '@/lib/csrf';
import {
  generateSanta2026CountdownEmail,
  generateSanta2026FinalHoursEmail,
  generateSanta2026LaunchEmail,
  generateSanta2026NewYear2027Email,
  generateSanta2026VipWarmupEmail,
  type SantaCampaignEmail,
  type SantaCampaignInput,
} from '@/lib/email-templates/santa-2026-campaigns';
import { renderSantaEmailHtml } from '@/lib/email-templates/santa-2026-layout';
import {
  createEmailCampaignSchema,
  type SantaPresetId,
} from '@/schemas/email-campaigns';

const SANTA_PRESET_RENDERERS: Record<
  SantaPresetId,
  (input?: SantaCampaignInput) => SantaCampaignEmail
> = {
  'santa-2026-vip-warmup': generateSanta2026VipWarmupEmail,
  'santa-2026-countdown': generateSanta2026CountdownEmail,
  'santa-2026-launch': generateSanta2026LaunchEmail,
  'santa-2026-final-hours': generateSanta2026FinalHoursEmail,
  'santa-2026-new-year-2027': generateSanta2026NewYear2027Email,
};

const PRESET_DEFAULT_SEGMENTS: Record<
  SantaPresetId,
  EmailCampaignRow['segment']
> = {
  'santa-2026-vip-warmup': 'recent_buyers_2026',
  'santa-2026-countdown': 'all_active',
  'santa-2026-launch': 'all_active',
  'santa-2026-final-hours': 'santa_wishers',
  'santa-2026-new-year-2027': 'all_active',
};

const SANTA_PRESETS_SUMMARY = [
  {
    id: 'santa-2026-vip-warmup',
    label: '1. VIP Warm-Up (Dec 10–12)',
    segment: 'recent_buyers_2026',
  },
  {
    id: 'santa-2026-countdown',
    label: '2. Countdown (Dec 16–18)',
    segment: 'all_active',
  },
  {
    id: 'santa-2026-launch',
    label: '3. Launch Day (Dec 22)',
    segment: 'all_active',
  },
  {
    id: 'santa-2026-final-hours',
    label: '4. Final 48h (Dec 29–30)',
    segment: 'santa_wishers',
  },
  {
    id: 'santa-2026-new-year-2027',
    label: '5. New Year 2027 (Jan 1)',
    segment: 'all_active',
  },
];

export async function GET(request: NextRequest) {
  const auth = await authenticateApiRequest(request);
  if (auth.error || !auth.user || !auth.supabase) {
    return NextResponse.json(
      { error: auth.error || 'Unauthorized' },
      { status: 401 }
    );
  }

  const access = await getUserAccess(auth.supabase);
  if (!access) {
    return NextResponse.json({ error: 'Merchant not found' }, { status: 404 });
  }
  if (!hasPermission(access, 'marketing', 'view')) {
    return NextResponse.json({ error: 'Permission denied' }, { status: 403 });
  }

  const [tenantRes, campaignsRes] = await Promise.all([
    auth.supabase
      .from('email_tenants')
      .select(EMAIL_TENANT_SELECT)
      .eq('merchant_id', access.merchantId)
      .maybeSingle<EmailTenantRow>(),
    auth.supabase
      .from('email_campaigns')
      .select(EMAIL_CAMPAIGN_SELECT)
      .eq('merchant_id', access.merchantId)
      .order('created_at', { ascending: false })
      .limit(50),
  ]);

  if (tenantRes.error || campaignsRes.error) {
    return NextResponse.json(
      { error: 'Failed to load email campaigns' },
      { status: 500 }
    );
  }

  return NextResponse.json({
    sesConfigured: getAwsSesConfig().configured,
    tenant: tenantRes.data ?? null,
    campaigns: (campaignsRes.data ?? []) as EmailCampaignRow[],
    santaPresets: SANTA_PRESETS_SUMMARY,
  });
}

export async function POST(request: NextRequest) {
  const auth = await authenticateApiRequest(request);
  if (auth.error || !auth.user || !auth.supabase) {
    return NextResponse.json(
      { error: auth.error || 'Unauthorized' },
      { status: 401 }
    );
  }

  const csrf = await checkCsrfProtection(request);
  if (!csrf.valid) {
    return (
      csrf.response ??
      NextResponse.json({ error: 'CSRF validation failed' }, { status: 403 })
    );
  }

  const access = await getUserAccess(auth.supabase);
  if (!access) {
    return NextResponse.json({ error: 'Merchant not found' }, { status: 404 });
  }
  if (!hasPermission(access, 'marketing', 'edit')) {
    return NextResponse.json({ error: 'Permission denied' }, { status: 403 });
  }

  const body = await request.json().catch(() => null);
  const parsed = createEmailCampaignSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'Invalid input', details: parsed.error.flatten() },
      { status: 400 }
    );
  }

  const { data: merchant } = await auth.supabase
    .from('merchants')
    .select('business_name, brand_colors, slug, custom_domain, support_email')
    .eq('id', access.merchantId)
    .maybeSingle();

  const brandName =
    typeof merchant?.business_name === 'string' && merchant.business_name.trim()
      ? merchant.business_name.trim()
      : 'Ogabassey';
  const customDomain =
    typeof merchant?.custom_domain === 'string' && merchant.custom_domain.trim()
      ? merchant.custom_domain.trim()
      : undefined;
  const storeUrl = customDomain
    ? `https://${customDomain}`
    : `https://usebaci.com/${merchant?.slug ?? 'ogabassey'}`;
  const replyToEmail =
    typeof merchant?.support_email === 'string' && merchant.support_email.trim()
      ? merchant.support_email.trim()
      : 'support@ogabassey.com';

  let insertPayload: Record<string, unknown>;
  if ('presetId' in parsed.data) {
    const renderer = SANTA_PRESET_RENDERERS[parsed.data.presetId];
    const generated = renderer({
      brandName,
      storeUrl,
      replyToEmail,
      useMergeFields: true,
    });
    insertPayload = {
      merchant_id: access.merchantId,
      name: `${parsed.data.presetId} (${generated.scheduleWindow})`,
      template_key: generated.id,
      subject: generated.subject,
      preview_text: generated.previewText,
      html_body: generated.html,
      text_body: generated.text,
      segment:
        parsed.data.segment ?? PRESET_DEFAULT_SEGMENTS[parsed.data.presetId],
      status: 'draft',
    };
  } else {
    const paragraphs = parsed.data.textBody
      .split(/\n{2,}/)
      .map((p) => p.trim())
      .filter(Boolean);
    const htmlBody =
      parsed.data.htmlBody ??
      renderSantaEmailHtml({
        brandName,
        storeUrl,
        replyToEmail,
        title: parsed.data.subject,
        previewText: parsed.data.previewText ?? parsed.data.subject,
        eyebrow: brandName,
        headline: parsed.data.subject,
        bodyParagraphs:
          paragraphs.length > 0 ? paragraphs : [parsed.data.textBody],
        ctaLabel: `Visit ${brandName}`,
        ctaUrl: storeUrl,
      });

    insertPayload = {
      merchant_id: access.merchantId,
      name: parsed.data.name,
      subject: parsed.data.subject,
      preview_text: parsed.data.previewText ?? null,
      html_body: htmlBody,
      text_body: parsed.data.textBody,
      segment: parsed.data.segment,
      status: 'draft',
    };
  }

  const { data: created, error } = await auth.supabase
    .from('email_campaigns')
    .insert(insertPayload)
    .select(EMAIL_CAMPAIGN_SELECT)
    .single<EmailCampaignRow>();

  if (error || !created) {
    return NextResponse.json(
      { error: 'Failed to create email campaign' },
      { status: 500 }
    );
  }

  return NextResponse.json({ campaign: created }, { status: 201 });
}
