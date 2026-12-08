import { escapeHtmlText } from '@/lib/sanitize';
import {
  DEFAULT_SANTA_EMAIL_ASSETS_BASE_URL,
  renderEyebrowPillHtml,
  renderFooterBarHtml,
  renderHeaderBarHtml,
  renderHeroBannerHtml,
  renderStampTicketHtml,
  renderStickerGridHtml,
  renderTactileCtaHtml,
  type SantaEyebrowTone,
  type SantaStampTicket,
  type SantaStickerCard,
} from './santa-2026-v2-blocks';
import { getSafeHttpUrl } from './shared';

export interface SantaBrandOptions {
  brandName?: string;
  primaryColor?: string;
  storeUrl?: string;
  santaUrl?: string;
  unsubscribeUrl?: string;
  replyToEmail?: string;
  copyrightYear?: number;
  assetsBaseUrl?: string;
  useMergeFields?: boolean;
}

export interface SantaLayoutParams extends SantaBrandOptions {
  title: string;
  previewText: string;
  eyebrow: string;
  eyebrowTone?: SantaEyebrowTone;
  headerBadge?: string;
  headline: string;
  subtitle?: string;
  bodyParagraphs: string[];
  highlights?: string[];
  stampTicket?: SantaStampTicket;
  stickerGridTitle?: string;
  stickerCards?: SantaStickerCard[];
  showHeroBanner?: boolean;
  ctaLabel: string;
  ctaUrl?: string;
  secondaryNote?: string;
}

const HEX_COLOR_REGEX = /^#[0-9a-f]{6}$/i;

export function resolveGreetingName(
  customerName?: string | null,
  useMergeFields = false
): string {
  const trimmed = customerName?.trim();
  if (trimmed) {
    return trimmed;
  }
  return useMergeFields ? '{{first_name}}' : 'there';
}

export function resolveBrandConfig(options: SantaBrandOptions = {}) {
  const brandName = options.brandName?.trim() || 'Ogabassey';
  const primaryColor =
    options.primaryColor && HEX_COLOR_REGEX.test(options.primaryColor.trim())
      ? options.primaryColor.trim()
      : '#D62027';
  const storeUrl = getSafeHttpUrl(options.storeUrl) ?? 'https://ogabassey.com';
  const baseStore = storeUrl.replace(/\/+$/, '');
  const santaUrl = getSafeHttpUrl(options.santaUrl) ?? `${baseStore}/santa`;
  const unsubscribeUrl =
    options.useMergeFields && !options.unsubscribeUrl
      ? '{{unsubscribe_url}}'
      : (getSafeHttpUrl(options.unsubscribeUrl) ?? `${baseStore}/unsubscribe`);
  const replyToEmail = options.replyToEmail?.trim() || 'support@ogabassey.com';
  const copyrightYear = options.copyrightYear ?? 2026;
  const assetsBaseUrl = (
    getSafeHttpUrl(options.assetsBaseUrl) ?? DEFAULT_SANTA_EMAIL_ASSETS_BASE_URL
  ).replace(/\/+$/, '');

  return {
    brandName,
    primaryColor,
    storeUrl: baseStore,
    santaUrl,
    unsubscribeUrl,
    replyToEmail,
    copyrightYear,
    assetsBaseUrl,
  };
}

function renderFallbackHighlights(highlights: string[]): string {
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#FFFBF3" style="margin: 0 0 22px 0; background-color: #FFFBF3; border: 2px dashed #1F1210; border-radius: 14px;">
    <tr>
      <td style="padding: 16px 20px;">
        <ul style="margin: 0; padding: 0 0 0 18px; color: #1F1210;">
          ${highlights
            .map(
              (item) =>
                `<li style="margin-bottom: 6px; font-size: 14px; line-height: 1.5; font-weight: 600;">${escapeHtmlText(item)}</li>`
            )
            .join('')}
        </ul>
      </td>
    </tr>
  </table>`;
}

export function renderSantaEmailHtml(params: SantaLayoutParams): string {
  const brand = resolveBrandConfig(params);
  const ctaUrl = getSafeHttpUrl(params.ctaUrl) ?? brand.santaUrl;
  const showHero = params.showHeroBanner !== false;

  const subtitleHtml = params.subtitle
    ? `<p style="margin: 0 0 18px 0; font-size: 15.5px; line-height: 1.5; font-weight: 600; color: #574844;">${escapeHtmlText(params.subtitle)}</p>`
    : '';

  const paragraphsHtml = params.bodyParagraphs
    .map(
      (paragraph) =>
        `<p style="margin: 0 0 14px 0; font-size: 15px; line-height: 1.6; color: #3B2F2D;">${escapeHtmlText(paragraph)}</p>`
    )
    .join('');

  const ticketHtml = params.stampTicket
    ? renderStampTicketHtml({
        ticket: params.stampTicket,
        assetsBaseUrl: brand.assetsBaseUrl,
      })
    : params.highlights && params.highlights.length > 0
      ? renderFallbackHighlights(params.highlights)
      : '';

  const stickerGridHtml =
    params.stickerCards && params.stickerCards.length > 0
      ? renderStickerGridHtml({
          title: params.stickerGridTitle,
          cards: params.stickerCards,
          assetsBaseUrl: brand.assetsBaseUrl,
        })
      : '';

  const secondaryNoteHtml = params.secondaryNote
    ? `<p style="margin: 0; font-size: 13px; line-height: 1.5; font-weight: 500; color: #78716C;">${escapeHtmlText(params.secondaryNote)}</p>`
    : '';

  return `<!DOCTYPE html>
<html lang="en" xmlns="http://www.w3.org/1999/xhtml" xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <meta name="color-scheme" content="light only">
  <meta name="supported-color-schemes" content="light">
  <title>${escapeHtmlText(params.title)}</title>
  <!--[if gte mso 9]>
  <xml>
    <o:OfficeDocumentSettings>
      <o:AllowPNG/>
      <o:PixelsPerInch>96</o:PixelsPerInch>
    </o:OfficeDocumentSettings>
  </xml>
  <![endif]-->
  <style>
    @media only screen and (max-width: 600px) {
      .outer-pad { padding: 10px !important; }
      .email-container { width: 100% !important; max-width: 100% !important; border-radius: 14px !important; table-layout: fixed !important; }
      .content-pad { padding: 22px 16px !important; }
      .header-pad { padding: 14px 16px !important; }
      .stack-col { display: block !important; width: 100% !important; box-sizing: border-box !important; padding: 0 0 12px 0 !important; }
      .hero-title { font-size: 23px !important; }
      .hero-img { width: 100% !important; height: auto !important; }
    }
  </style>
</head>
<body bgcolor="#FFF7EB" style="margin: 0; padding: 0; background-color: #FFF7EB; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; color: #1F1210; -webkit-text-size-adjust: 100%; -ms-text-size-adjust: 100%;">
  <div style="display: none; max-height: 0; overflow: hidden; opacity: 0;">${escapeHtmlText(params.previewText)}</div>
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#FFF7EB" class="outer-pad" style="background-color: #FFF7EB; padding: 28px 12px; mso-table-lspace: 0pt; mso-table-rspace: 0pt;">
    <tr>
      <td align="center">
        <!--[if mso]><table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0" align="center"><tr><td><![endif]-->
        <table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0" bgcolor="#FFFFFF" class="email-container" style="max-width: 600px; width: 100%; table-layout: fixed; background-color: #FFFFFF; border-radius: 18px; overflow: hidden; border-top: 2px solid #1F1210; border-left: 2px solid #1F1210; border-right: 4px solid #1F1210; border-bottom: 4px solid #1F1210; box-shadow: 6px 6px 0 #1F1210; mso-table-lspace: 0pt; mso-table-rspace: 0pt;">
          ${renderHeaderBarHtml({ brandName: brand.brandName, assetsBaseUrl: brand.assetsBaseUrl, headerBadge: params.headerBadge ?? 'SANTA • 2026' })}
          ${showHero ? renderHeroBannerHtml({ brandName: brand.brandName, assetsBaseUrl: brand.assetsBaseUrl }) : ''}
          <tr>
            <td class="content-pad" bgcolor="#FFFFFF" style="padding: 26px; background-color: #FFFFFF;">
              ${renderEyebrowPillHtml({ eyebrow: params.eyebrow, tone: params.eyebrowTone ?? 'rose' })}
              <h1 class="hero-title" style="margin: 0 0 10px 0; font-size: 27px; line-height: 1.18; font-weight: 900; letter-spacing: -0.025em; color: #1F1210;">${escapeHtmlText(params.headline)}</h1>
              ${subtitleHtml}
              ${paragraphsHtml}
              ${ticketHtml}
              ${stickerGridHtml}
              ${renderTactileCtaHtml({ ctaLabel: params.ctaLabel, ctaUrl, assetsBaseUrl: brand.assetsBaseUrl, primaryColor: brand.primaryColor })}
              ${secondaryNoteHtml}
            </td>
          </tr>
          ${renderFooterBarHtml({ brandName: brand.brandName, storeUrl: brand.storeUrl, replyToEmail: brand.replyToEmail, unsubscribeUrl: brand.unsubscribeUrl, copyrightYear: brand.copyrightYear, assetsBaseUrl: brand.assetsBaseUrl })}
        </table>
        <!--[if mso]></td></tr></table><![endif]-->
      </td>
    </tr>
  </table>
</body>
</html>`;
}

export function renderSantaEmailText(params: SantaLayoutParams): string {
  const brand = resolveBrandConfig(params);
  const ctaUrl = getSafeHttpUrl(params.ctaUrl) ?? brand.santaUrl;
  const highlightsBlock =
    params.highlights && params.highlights.length > 0
      ? `\n${params.highlights.map((item) => `- ${item}`).join('\n')}\n`
      : '';
  const secondaryBlock = params.secondaryNote
    ? `\n${params.secondaryNote}\n`
    : '';

  return [
    `${params.eyebrow} — ${brand.brandName}`,
    params.headline,
    params.subtitle ?? '',
    '',
    ...params.bodyParagraphs,
    highlightsBlock.trim(),
    `${params.ctaLabel}: ${ctaUrl}`,
    secondaryBlock.trim(),
    '',
    `Questions? Reply to ${brand.replyToEmail}`,
    `Unsubscribe: ${brand.unsubscribeUrl}`,
    `© ${brand.copyrightYear} ${brand.brandName}`,
  ]
    .filter((line, index, arr) => !(line === '' && arr[index - 1] === ''))
    .join('\n');
}
