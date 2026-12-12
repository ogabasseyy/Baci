import { escapeHtmlAttribute, escapeHtmlText } from '@/lib/sanitize';
import { getSafeHttpUrl } from './shared';

export const DEFAULT_SANTA_EMAIL_ASSETS_BASE_URL =
  'https://baci-email-assets.ogabassey-ai.workers.dev/email-assets/santa-2026';

export type SantaStickerIconKey =
  | 'phone'
  | 'laptop'
  | 'sparkle'
  | 'bnpl'
  | 'shield';

export type SantaEyebrowTone = 'rose' | 'gold' | 'emerald';

export interface SantaStickerCard {
  stampCode: string;
  title: string;
  description: string;
  icon: SantaStickerIconKey;
  bgColor: string;
  codeColor: string;
}

export interface SantaStampRow {
  label: string;
  value: string;
  valueColor?: string;
  strikethrough?: boolean;
  emphasize?: boolean;
}

export interface SantaStampTicket {
  badgeLabel: string;
  badgeSubtext?: string;
  codeLabel?: string;
  showApprovedSeal?: boolean;
  rows: SantaStampRow[];
}

export const TACTILE_BORDER =
  'border: 2px solid #1F1210; border-right-width: 4px; border-bottom-width: 4px;';

export function wrapGmailWhite(innerHtml: string): string {
  return `<span class="gmail-blend-screen"><span class="gmail-blend-difference">${innerHtml}</span></span>`;
}

export function renderBrandWordmarkHtml(
  brandName: string,
  variant: 'header' | 'footer' = 'header'
): string {
  const trimmed = brandName.trim() || 'Ogabassey';
  if (trimmed.toLowerCase() !== 'ogabassey') {
    const size = variant === 'header' ? 20 : 18;
    const align = variant === 'footer' ? 'margin: 0 auto 6px auto;' : '';
    return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="display: inline-table; vertical-align: middle; border-collapse: collapse; ${align}"><tr><td><span class="dm-text" style="font-size: ${size}px; font-weight: 900; letter-spacing: -0.04em; color: #1F1210;">${escapeHtmlText(trimmed)}</span></td></tr></table>`;
  }

  const isHeader = variant === 'header';
  const circle = isHeader ? 16 : 14;
  const padTop = isHeader ? 4 : 3;
  const padLeft = 4;
  const barW = isHeader ? 8 : 7;
  const barH = 3;
  const gapH = 2;
  const fontSize = isHeader ? 21 : 18;
  const tableAlign = isHeader ? '' : 'margin: 0 auto 6px auto;';
  const barHtml = `<div style="width: ${barW}px; height: ${barH}px; background-color: #FFFFFF; background-image: linear-gradient(#FFFFFF, #FFFFFF); border-radius: 0 2px 2px 0; font-size: 1px; line-height: ${barH}px; mso-line-height-rule: exactly;">&nbsp;</div>`;

  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="display: inline-table; vertical-align: middle; border-collapse: collapse; ${tableAlign}">
    <tr>
      <td valign="middle" style="padding: 0; line-height: 0;">
        <div style="width: ${circle}px; height: ${circle}px; border-radius: 50%; background-color: #D62027; background-image: linear-gradient(#D62027, #D62027); overflow: hidden;">
          <div style="padding: ${padTop}px 0 0 ${padLeft}px;">
            ${barHtml}
            <div style="height: ${gapH}px; font-size: 1px; line-height: ${gapH}px;">&nbsp;</div>
            ${barHtml}
          </div>
        </div>
      </td>
      <td valign="middle" style="padding-left: 1px; white-space: nowrap; font-size: ${fontSize}px; font-weight: 900; letter-spacing: -0.04em; line-height: 1;"><span style="color: #D62027;">ga</span><span class="dm-text" style="color: #1F1210;">bassey</span><sup class="dm-muted" style="font-size: 10px; font-weight: 700; color: #78716C;">&reg;</sup></td>
    </tr>
  </table>`;
}

export function renderHeaderBarHtml(params: {
  brandName: string;
  assetsBaseUrl?: string;
  headerBadge: string;
}): string {
  return `<tr>
    <td class="header-pad dm-espresso" bgcolor="#FFFBF3" style="background-color: #FFFBF3; padding: 15px 22px; border-bottom: 3px solid #1F1210;">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-collapse: collapse;">
        <tr>
          <td align="left" valign="middle">${renderBrandWordmarkHtml(params.brandName, 'header')}</td>
          <td align="right" valign="middle">
            <span class="dm-pill-gold" style="display: inline-block; padding: 5px 11px; border-radius: 999px; background-color: #F7C948; ${TACTILE_BORDER} box-shadow: 2px 2px 0 #D62027; font-size: 10px; font-weight: 900; letter-spacing: 0.08em; color: #1F1210; text-transform: uppercase; white-space: nowrap;">${escapeHtmlText(params.headerBadge)}</span>
          </td>
        </tr>
      </table>
    </td>
  </tr>`;
}

// Keep both text lines and the date white under Gmail inversion. Clients
// that drop gradients can recolor the neutral fallback and text together.
export function renderHeroBannerHtml(_params: {
  brandName: string;
  assetsBaseUrl?: string;
}): string {
  return `<tr>
    <td class="dm-hero" bgcolor="#242424" style="background-color: #242424; background-image: linear-gradient(#991B1B, #991B1B); padding: 14px; border-bottom: 3px solid #1F1210;">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#181818" class="dm-hero-inner" style="background-color: #181818; background-image: linear-gradient(#7F1D1D, #7F1D1D); border: 2px dashed #FFF7EB; border-radius: 12px; border-collapse: separate;">
        <tr>
          <td style="padding: 18px;">
            <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
              <tr>
                <td width="66%" valign="middle" class="stack-col" style="padding-right: 12px;">
                  <span style="display: inline-block; padding: 4px 10px; border-radius: 999px; background-color: #1A110F; border: 1px solid #F7C948; font-size: 10px; font-weight: 800; letter-spacing: 0.08em; color: #F7C948; text-transform: uppercase;">&#9679; SANTA WORKSHOP &bull; 2026</span>
                  <p style="margin: 12px 0 8px 0; font-size: 26px; line-height: 1.08; font-weight: 900; letter-spacing: -0.03em; color: #FFFFFF;">
                    ${wrapGmailWhite('Big wishes.')}<br />
                    ${wrapGmailWhite('Santa price tags.')}
                  </p>
                  <p style="margin: 0; font-size: 12.5px; line-height: 1.45; font-weight: 600; color: #FFFFFF;">${wrapGmailWhite('Dec 13&ndash;31 &bull; Savings Challenge &bull; 30% Cheer Plan')}</p>
                </td>
                <td width="34%" align="center" valign="middle" class="stack-col hero-right-col">
                  <table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin: 0 auto 8px auto; border-collapse: separate;">
                    <tr>
                      <td align="center" valign="middle" bgcolor="#FFF7EB" class="dm-santa-tile" style="width: 84px; min-width: 84px; height: 84px; border-radius: 20px; background-color: #FFF7EB; ${TACTILE_BORDER} box-shadow: 3px 3px 0 #1F1210;">
                        <span style="font-size: 46px; line-height: 80px;">&#127877;&#127998;</span>
                      </td>
                    </tr>
                  </table>
                  <span class="dm-ai-pill" style="display: inline-block; padding: 4px 10px; border-radius: 999px; background-color: #045736; background-image: linear-gradient(#045736, #045736); color: #FFFFFF; font-size: 9.5px; font-weight: 800; letter-spacing: 0.06em; text-transform: uppercase; border: 1px solid #FFF7EB; white-space: nowrap;">${wrapGmailWhite('AI DEAL-MAKER')}</span>
                </td>
              </tr>
            </table>
          </td>
        </tr>
      </table>
    </td>
  </tr>`;
}

export function renderFooterBarHtml(params: {
  brandName: string;
  storeUrl: string;
  replyToEmail: string;
  unsubscribeUrl: string;
  copyrightYear: number;
  assetsBaseUrl?: string;
}): string {
  const safeUnsub =
    params.unsubscribeUrl === '{{unsubscribe_url}}'
      ? '{{unsubscribe_url}}'
      : (getSafeHttpUrl(params.unsubscribeUrl) ??
        `${params.storeUrl}/unsubscribe`);

  return `<tr>
    <td class="dm-espresso" bgcolor="#FFFBF3" style="background-color: #FFFBF3; padding: 24px 26px; border-top: 3px solid #1F1210; text-align: center;">
      ${renderBrandWordmarkHtml(params.brandName, 'footer')}
      <p class="dm-muted" style="margin: 0 0 10px 0; font-size: 12px; font-weight: 700; color: #574844;">Good Tech. Great Value.</p>
      <p class="dm-muted" style="margin: 0; font-size: 11.5px; color: #78716C;">
        <a class="dm-gold" href="mailto:${escapeHtmlAttribute(params.replyToEmail)}" style="color: #D62027; font-weight: 700; text-decoration: underline;">${escapeHtmlText(params.replyToEmail)}</a> &bull; <a class="dm-text" href="${escapeHtmlAttribute(params.storeUrl)}" style="color: #1F1210; font-weight: 700; text-decoration: underline;">${escapeHtmlText(params.brandName)}</a> &bull; <a class="dm-muted" href="${escapeHtmlAttribute(safeUnsub)}" style="color: #78716C; text-decoration: underline;">Unsubscribe</a>
      </p>
      <p class="dm-muted" style="margin: 6px 0 0 0; font-size: 11px; color: #78716C;">&copy; ${params.copyrightYear} ${escapeHtmlText(params.brandName)}</p>
    </td>
  </tr>`;
}
