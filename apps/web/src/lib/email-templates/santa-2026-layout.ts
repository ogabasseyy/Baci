import { escapeHtmlAttribute, escapeHtmlText } from '@/lib/sanitize';
import { getSafeHttpUrl } from './shared';

export interface SantaBrandOptions {
  brandName?: string;
  primaryColor?: string;
  storeUrl?: string;
  santaUrl?: string;
  unsubscribeUrl?: string;
  replyToEmail?: string;
  copyrightYear?: number;
}

export interface SantaLayoutParams extends SantaBrandOptions {
  title: string;
  previewText: string;
  eyebrow: string;
  headline: string;
  bodyParagraphs: string[];
  highlights?: string[];
  ctaLabel: string;
  ctaUrl?: string;
  secondaryNote?: string;
}

const HEX_COLOR_REGEX = /^#[0-9a-f]{6}$/i;

export function resolveGreetingName(customerName?: string | null): string {
  const trimmed = customerName?.trim();
  return trimmed || 'there';
}

export function resolveBrandConfig(options: SantaBrandOptions = {}) {
  const brandName = options.brandName?.trim() || 'Ogabassey';
  const primaryColor =
    options.primaryColor && HEX_COLOR_REGEX.test(options.primaryColor.trim())
      ? options.primaryColor.trim()
      : '#b91c1c';
  const storeUrl = getSafeHttpUrl(options.storeUrl) ?? 'https://ogabassey.com';
  const baseStore = storeUrl.replace(/\/+$/, '');
  const santaUrl = getSafeHttpUrl(options.santaUrl) ?? `${baseStore}/santa`;
  const unsubscribeUrl =
    getSafeHttpUrl(options.unsubscribeUrl) ?? `${baseStore}/unsubscribe`;
  const replyToEmail = options.replyToEmail?.trim() || 'support@ogabassey.com';
  const copyrightYear = options.copyrightYear ?? 2026;

  return {
    brandName,
    primaryColor,
    storeUrl: baseStore,
    santaUrl,
    unsubscribeUrl,
    replyToEmail,
    copyrightYear,
  };
}

export function renderSantaEmailHtml(params: SantaLayoutParams): string {
  const brand = resolveBrandConfig(params);
  const ctaUrl = getSafeHttpUrl(params.ctaUrl) ?? brand.santaUrl;

  const paragraphsHtml = params.bodyParagraphs
    .map(
      (paragraph) =>
        `<p style="margin: 0 0 16px 0; font-size: 16px; line-height: 1.65; color: #334155;">${escapeHtmlText(paragraph)}</p>`
    )
    .join('');

  const highlightsHtml =
    params.highlights && params.highlights.length > 0
      ? `
      <ul style="margin: 0 0 24px 0; padding: 18px 20px 18px 36px; background-color: #fef2f2; border: 1px solid #fecaca; border-radius: 10px; color: #1e293b;">
        ${params.highlights
          .map(
            (item) =>
              `<li style="margin-bottom: 8px; font-size: 15px; line-height: 1.55;">${escapeHtmlText(item)}</li>`
          )
          .join('')}
      </ul>`
      : '';

  const secondaryNoteHtml = params.secondaryNote
    ? `<p style="margin: 20px 0 0 0; font-size: 13px; line-height: 1.5; color: #64748b;">${escapeHtmlText(params.secondaryNote)}</p>`
    : '';

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${escapeHtmlText(params.title)}</title>
</head>
<body style="margin: 0; padding: 0; background-color: #f8fafc; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif;">
  <div style="display: none; max-height: 0; overflow: hidden; opacity: 0;">${escapeHtmlText(params.previewText)}</div>
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background-color: #f8fafc; padding: 32px 12px;">
    <tr>
      <td align="center">
        <table role="presentation" width="600" cellpadding="0" cellspacing="0" style="max-width: 600px; width: 100%; background-color: #ffffff; border-radius: 14px; overflow: hidden; border: 1px solid #e2e8f0;">
          <tr>
            <td style="background-color: ${escapeHtmlAttribute(brand.primaryColor)}; padding: 32px 32px 28px 32px; color: #ffffff;">
              <p style="margin: 0 0 8px 0; font-size: 12px; font-weight: 700; letter-spacing: 0.08em; text-transform: uppercase; color: #fee2e2;">${escapeHtmlText(params.eyebrow)}</p>
              <h1 style="margin: 0; font-size: 26px; line-height: 1.25; font-weight: 800; color: #ffffff;">${escapeHtmlText(params.headline)}</h1>
            </td>
          </tr>
          <tr>
            <td style="padding: 32px;">
              ${paragraphsHtml}
              ${highlightsHtml}
              <table role="presentation" cellpadding="0" cellspacing="0" style="margin: 24px 0 8px 0;">
                <tr>
                  <td style="background-color: ${escapeHtmlAttribute(brand.primaryColor)}; border-radius: 8px;">
                    <a href="${escapeHtmlAttribute(ctaUrl)}" style="display: inline-block; padding: 14px 26px; font-size: 15px; font-weight: 700; color: #ffffff; text-decoration: none;">${escapeHtmlText(params.ctaLabel)}</a>
                  </td>
                </tr>
              </table>
              ${secondaryNoteHtml}
            </td>
          </tr>
          <tr>
            <td style="background-color: #f8fafc; padding: 24px 32px; border-top: 1px solid #e2e8f0; text-align: center;">
              <p style="margin: 0 0 8px 0; font-size: 13px; color: #64748b;">
                Questions? Reply to <a href="mailto:${escapeHtmlAttribute(brand.replyToEmail)}" style="color: #0f172a; text-decoration: underline;">${escapeHtmlText(brand.replyToEmail)}</a> or visit <a href="${escapeHtmlAttribute(brand.storeUrl)}" style="color: #0f172a; text-decoration: underline;">${escapeHtmlText(brand.brandName)}</a>.
              </p>
              <p style="margin: 0; font-size: 12px; color: #94a3b8;">
                &copy; ${brand.copyrightYear} ${escapeHtmlText(brand.brandName)}. <a href="${escapeHtmlAttribute(brand.unsubscribeUrl)}" style="color: #64748b; text-decoration: underline;">Unsubscribe</a>
              </p>
            </td>
          </tr>
        </table>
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
