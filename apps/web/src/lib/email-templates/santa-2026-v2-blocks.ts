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

const STICKER_FILE_MAP: Record<SantaStickerIconKey, string> = {
  phone: 'sticker-phone.png',
  laptop: 'sticker-laptop.png',
  sparkle: 'sticker-sparkle.png',
  bnpl: 'sticker-bnpl.png',
  shield: 'sticker-shield.png',
};

const EYEBROW_TONE_STYLES: Record<
  SantaEyebrowTone,
  { bg: string; text: string }
> = {
  rose: { bg: '#FFE4E6', text: '#9F1239' },
  gold: { bg: '#F7C948', text: '#1F1210' },
  emerald: { bg: '#ECFDF5', text: '#045736' },
};

const TICKET_COLOR_CLASS_MAP: Record<string, string> = {
  '#D62027': 'dm-red',
  '#045736': 'dm-green',
  '#78716C': 'dm-muted',
};

const TILE_DARK_CLASS_MAP: Record<string, { tile: string; code: string }> = {
  '#FFF1F2': { tile: 'dm-tile-rose', code: 'dm-tile-code-rose' },
  '#ECFDF5': { tile: 'dm-tile-mint', code: 'dm-tile-code-mint' },
  '#FEF9C3': { tile: 'dm-tile-lemon', code: 'dm-tile-code-lemon' },
  '#E0F2FE': { tile: 'dm-tile-sky', code: 'dm-tile-code-sky' },
  '#EEF2FF': { tile: 'dm-tile-indigo', code: 'dm-tile-code-indigo' },
};

const TACTILE_BORDER =
  'border-top: 2px solid #1F1210; border-left: 2px solid #1F1210; border-right: 4px solid #1F1210; border-bottom: 4px solid #1F1210;';

function wrapGmailWhite(innerHtml: string): string {
  return `<span class="gmail-blend-screen"><span class="gmail-blend-difference">${innerHtml}</span></span>`;
}

export function renderHeaderBarHtml(params: {
  brandName: string;
  assetsBaseUrl: string;
  headerBadge: string;
}): string {
  const logoSrc = escapeHtmlAttribute(
    `${params.assetsBaseUrl}/ogabassey-logo-white.png`
  );
  return `<tr>
    <td class="header-pad dm-espresso" bgcolor="#1A110F" style="background-color: #1A110F; background-image: linear-gradient(#1A110F, #1A110F); padding: 15px 24px; border-bottom: 3px solid #1F1210;">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-collapse: collapse;">
        <tr>
          <td align="left" valign="middle">
            <img src="${logoSrc}" alt="${escapeHtmlAttribute(params.brandName)}" width="148" height="26" style="display: block; width: 148px; height: 26px; border: 0;" />
          </td>
          <td align="right" valign="middle">
            <span class="dm-pill-gold" style="display: inline-block; padding: 5px 11px; border-radius: 999px; background-color: #F7C948; background-image: linear-gradient(#F7C948, #F7C948); ${TACTILE_BORDER} box-shadow: 2px 2px 0 #D62027; font-size: 10px; font-weight: 900; letter-spacing: 0.08em; color: #1F1210; text-transform: uppercase;">${escapeHtmlText(params.headerBadge)}</span>
          </td>
        </tr>
      </table>
    </td>
  </tr>`;
}

export function renderHeroBannerHtml(params: {
  brandName: string;
  assetsBaseUrl: string;
}): string {
  const heroSrc = escapeHtmlAttribute(
    `${params.assetsBaseUrl}/santa-hero-v2.gif`
  );
  return `<tr>
    <td class="dm-espresso" bgcolor="#221410" style="background-color: #221410; background-image: linear-gradient(#221410, #221410); padding: 0; line-height: 0; border-bottom: 3px solid #1F1210;">
      <img src="${heroSrc}" alt="${escapeHtmlAttribute(`${params.brandName} Santa AI Workshop 2026 — Big Wishes, Santa Price Tags`)}" width="600" height="280" class="hero-img" style="display: block; width: 100%; max-width: 600px; height: auto; border: 0;" />
    </td>
  </tr>`;
}

export function renderEyebrowPillHtml(params: {
  eyebrow: string;
  tone: SantaEyebrowTone;
}): string {
  const palette = EYEBROW_TONE_STYLES[params.tone];
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin: 0 0 12px 0; border-collapse: collapse;">
    <tr>
      <td class="dm-pill-${params.tone}" bgcolor="${palette.bg}" style="padding: 5px 12px; border-radius: 999px; background-color: ${palette.bg}; ${TACTILE_BORDER} box-shadow: 2px 2px 0 #1F1210;">
        <span style="font-size: 11px; font-weight: 900; letter-spacing: 0.07em; text-transform: uppercase; color: ${palette.text};">${escapeHtmlText(params.eyebrow)}</span>
      </td>
    </tr>
  </table>`;
}

export function renderStampTicketHtml(params: {
  ticket: SantaStampTicket;
  assetsBaseUrl: string;
}): string {
  const { ticket } = params;
  const sealSrc = escapeHtmlAttribute(
    `${params.assetsBaseUrl}/approved-stamp-v2.png`
  );
  const topRight = ticket.showApprovedSeal
    ? `<img src="${sealSrc}" alt="Santa Approved" width="128" height="54" style="display: inline-block; width: 128px; height: 54px; border: 0;" />`
    : `<span class="dm-gold" style="font-size: 11px; font-weight: 800; color: #9A3412;">${escapeHtmlText(ticket.codeLabel ?? 'OG / 2026')}</span>`;

  const topLeft = ticket.badgeSubtext
    ? `<p class="dm-red" style="margin: 0; font-size: 11px; font-weight: 900; letter-spacing: 0.09em; text-transform: uppercase; color: #D62027;">${escapeHtmlText(ticket.badgeLabel)}</p>
       <p class="dm-muted" style="margin: 2px 0 0 0; font-size: 12px; font-weight: 600; color: #78716C;">${escapeHtmlText(ticket.badgeSubtext)}</p>`
    : `<span style="display: inline-block; padding: 3px 9px; border-radius: 6px; background-color: #045736; background-image: linear-gradient(#045736, #045736); color: #FFFFFF; font-size: 10px; font-weight: 800; letter-spacing: 0.08em; text-transform: uppercase;">${wrapGmailWhite(escapeHtmlText(ticket.badgeLabel))}</span>`;

  const rowsHtml = ticket.rows
    .map((row, index) => {
      const isLast = index === ticket.rows.length - 1;
      const borderStyle = isLast ? '' : ' border-bottom: 1px dashed #D6D3D1;';
      const rowClass = isLast ? '' : ' dm-ticket-row';
      const padBottom = isLast ? '0' : '7px';
      const valColor = row.valueColor ?? '#1F1210';
      const valDarkClass =
        TICKET_COLOR_CLASS_MAP[valColor.toUpperCase()] ?? 'dm-text';
      const valSize = row.emphasize ? '16px' : '13px';
      const strike = row.strikethrough
        ? ' text-decoration: line-through; font-weight: 500;'
        : ' font-weight: 800;';
      return `<tr>
        <td class="dm-muted${rowClass}" style="padding: 7px 0 ${padBottom} 0; font-size: 13px; font-weight: 600; color: #78716C;${borderStyle}">${escapeHtmlText(row.label)}</td>
        <td align="right" class="${valDarkClass}${rowClass}" style="padding: 7px 0 ${padBottom} 0; font-size: ${valSize};${strike} color: ${valColor};${borderStyle}">${escapeHtmlText(row.value)}</td>
      </tr>`;
    })
    .join('');

  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#FFFBF3" class="dm-ticket" style="margin: 0 0 22px 0; background-color: #FFFBF3; border: 2px dashed #1F1210; border-radius: 14px;">
    <tr>
      <td bgcolor="#FFFBF3" class="dm-ticket-cell" style="padding: 16px 18px; background-color: #FFFBF3;">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin: 0 0 10px 0;">
          <tr>
            <td align="left" valign="middle">${topLeft}</td>
            <td align="right" valign="middle">${topRight}</td>
          </tr>
        </table>
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-collapse: collapse;">
          ${rowsHtml}
        </table>
      </td>
    </tr>
  </table>`;
}

function renderStickerCardCell(
  card: SantaStickerCard,
  assetsBaseUrl: string,
  cellPad: string
): string {
  const iconSrc = escapeHtmlAttribute(
    `${assetsBaseUrl}/${STICKER_FILE_MAP[card.icon]}`
  );
  const darkClasses = TILE_DARK_CLASS_MAP[card.bgColor.toUpperCase()] ?? {
    tile: 'dm-tile-rose',
    code: 'dm-tile-code-rose',
  };
  return `<td width="50%" valign="top" class="stack-col" style="padding: ${cellPad};">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${card.bgColor}" class="${darkClasses.tile}" style="background-color: ${card.bgColor}; ${TACTILE_BORDER} border-radius: 14px; box-shadow: 3px 3px 0 #1F1210;">
      <tr>
        <td style="padding: 13px;">
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
            <tr>
              <td width="54" valign="top" style="padding-right: 10px;">
                <img src="${iconSrc}" alt="${escapeHtmlAttribute(card.title)}" width="44" height="44" style="display: block; width: 44px; height: 44px; border: 0;" />
              </td>
              <td valign="top">
                <p class="${darkClasses.code}" style="margin: 0 0 2px 0; font-size: 10px; font-weight: 900; color: ${card.codeColor};">${escapeHtmlText(card.stampCode)}</p>
                <p class="dm-text" style="margin: 0 0 3px 0; font-size: 14px; font-weight: 900; color: #1F1210;">${escapeHtmlText(card.title)}</p>
                <p class="dm-subtext" style="margin: 0; font-size: 12px; line-height: 1.4; color: #44403C;">${escapeHtmlText(card.description)}</p>
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </td>`;
}

export function renderStickerGridHtml(params: {
  title?: string;
  cards: SantaStickerCard[];
  assetsBaseUrl: string;
}): string {
  if (params.cards.length === 0) {
    return '';
  }
  const heading = params.title
    ? `<p class="dm-muted" style="margin: 0 0 12px 0; font-size: 11px; font-weight: 900; letter-spacing: 0.08em; text-transform: uppercase; color: #78716C;">${escapeHtmlText(params.title)}</p>`
    : '';

  const rows: string[] = [];
  for (let i = 0; i < params.cards.length; i += 2) {
    const left = params.cards[i];
    const right = params.cards[i + 1];
    const isLastRow = i + 2 >= params.cards.length;
    const marginBottom = isLastRow ? '22px' : '12px';

    if (right) {
      rows.push(`<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin: 0 0 ${marginBottom} 0;">
        <tr>
          ${renderStickerCardCell(left, params.assetsBaseUrl, '0 6px 0 0')}
          ${renderStickerCardCell(right, params.assetsBaseUrl, '0 0 0 6px')}
        </tr>
      </table>`);
    } else {
      rows.push(`<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin: 0 0 ${marginBottom} 0;">
        <tr>${renderStickerCardCell(left, params.assetsBaseUrl, '0')}</tr>
      </table>`);
    }
  }
  return `${heading}${rows.join('')}`;
}

export function renderTactileCtaHtml(params: {
  ctaLabel: string;
  ctaUrl: string;
  assetsBaseUrl: string;
  primaryColor: string;
}): string {
  const arrowSrc = escapeHtmlAttribute(
    `${params.assetsBaseUrl}/glow-arrow-v2.gif`
  );
  const bg = escapeHtmlAttribute(params.primaryColor);
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin: 6px 0 18px 0;">
    <tr>
      <td class="dm-cta" bgcolor="${bg}" style="background-color: ${bg}; background-image: linear-gradient(${bg}, ${bg}); border-radius: 999px; ${TACTILE_BORDER} box-shadow: 4px 4px 0 #1F1210; mso-padding-alt: 14px 26px;">
        <a href="${escapeHtmlAttribute(params.ctaUrl)}" style="display: inline-block; padding: 14px 26px; font-size: 15px; font-weight: 900; color: #FFFFFF; text-decoration: none; line-height: 22px;">
          ${wrapGmailWhite(`<span style="vertical-align: middle;">${escapeHtmlText(params.ctaLabel)}</span>`)}
          <img src="${arrowSrc}" alt="" width="30" height="22" style="display: inline-block; vertical-align: middle; margin-left: 8px; width: 30px; height: 22px; border: 0;" />
        </a>
      </td>
    </tr>
  </table>`;
}

export function renderFooterBarHtml(params: {
  brandName: string;
  storeUrl: string;
  replyToEmail: string;
  unsubscribeUrl: string;
  copyrightYear: number;
  assetsBaseUrl: string;
}): string {
  const logoSrc = escapeHtmlAttribute(
    `${params.assetsBaseUrl}/ogabassey-logo-white.png`
  );
  const safeUnsub =
    params.unsubscribeUrl === '{{unsubscribe_url}}'
      ? '{{unsubscribe_url}}'
      : (getSafeHttpUrl(params.unsubscribeUrl) ??
        `${params.storeUrl}/unsubscribe`);

  return `<tr>
    <td class="dm-espresso" bgcolor="#1A110F" style="background-color: #1A110F; background-image: linear-gradient(#1A110F, #1A110F); padding: 24px 26px; border-top: 3px solid #1F1210; text-align: center;">
      <img src="${logoSrc}" alt="${escapeHtmlAttribute(params.brandName)}" width="125" height="22" style="display: inline-block; width: 125px; height: 22px; margin: 0 0 8px 0; border: 0;" />
      <p style="margin: 0 0 10px 0; font-size: 12px; color: #D6D3D1;">${wrapGmailWhite('Making Smartphones Accessible and Affordable')}</p>
      <p style="margin: 0 0 6px 0; font-size: 12.5px; color: #E7DDD6;">
        ${wrapGmailWhite('Questions? Reply to ')}<a href="mailto:${escapeHtmlAttribute(params.replyToEmail)}" style="color: #F7C948; font-weight: 700; text-decoration: underline;">${escapeHtmlText(params.replyToEmail)}</a>${wrapGmailWhite(' or visit ')}<a href="${escapeHtmlAttribute(params.storeUrl)}" style="color: #FFFFFF; font-weight: 700; text-decoration: underline;">${wrapGmailWhite(escapeHtmlText(params.brandName))}</a>
      </p>
      <p style="margin: 0; font-size: 11.5px; color: #A8A29E;">
        ${wrapGmailWhite(`&copy; ${params.copyrightYear} ${escapeHtmlText(params.brandName)}. `)}<a href="${escapeHtmlAttribute(safeUnsub)}" style="color: #D6D3D1; text-decoration: underline;">${wrapGmailWhite('Unsubscribe')}</a>
      </p>
    </td>
  </tr>`;
}
