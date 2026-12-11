import { escapeHtmlAttribute, escapeHtmlText } from '@/lib/sanitize';
import {
  DEFAULT_SANTA_EMAIL_ASSETS_BASE_URL,
  renderFooterBarHtml,
  renderHeaderBarHtml,
  renderHeroBannerHtml,
  type SantaEyebrowTone,
  type SantaStampRow,
  type SantaStampTicket,
  type SantaStickerCard,
  type SantaStickerIconKey,
  TACTILE_BORDER,
  wrapGmailWhite,
} from './santa-2026-v2-chrome';

export {
  DEFAULT_SANTA_EMAIL_ASSETS_BASE_URL,
  renderFooterBarHtml,
  renderHeaderBarHtml,
  renderHeroBannerHtml,
  type SantaEyebrowTone,
  type SantaStampRow,
  type SantaStampTicket,
  type SantaStickerCard,
  type SantaStickerIconKey,
};

const STICKER_GLYPH_MAP: Record<
  SantaStickerIconKey,
  { bg: string; html: string }
> = {
  phone: { bg: '#FFE4E6', html: '&#128241;' },
  laptop: { bg: '#D1FAE5', html: '&#128187;' },
  sparkle: { bg: '#1A110F', html: '&#10024;' },
  bnpl: {
    bg: '#FFFFFF',
    html: '<span style="font-size: 14px; font-weight: 900; letter-spacing: -0.02em; line-height: 44px; white-space: nowrap; color: #D62027;">30%</span>',
  },
  shield: { bg: '#E0E7FF', html: '&#128737;&#65039;' },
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

export function renderEyebrowPillHtml(params: {
  eyebrow: string;
  tone: SantaEyebrowTone;
}): string {
  const palette = EYEBROW_TONE_STYLES[params.tone];
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin: 0 0 12px 0; border-collapse: separate;">
    <tr>
      <td class="dm-pill-${params.tone}" bgcolor="${palette.bg}" style="padding: 5px 12px; border-radius: 999px; background-color: ${palette.bg}; ${TACTILE_BORDER} box-shadow: 2px 2px 0 #1F1210;">
        <span style="font-size: 11px; font-weight: 900; letter-spacing: 0.07em; text-transform: uppercase; color: ${palette.text};">${escapeHtmlText(params.eyebrow)}</span>
      </td>
    </tr>
  </table>`;
}

export function renderStampTicketHtml(params: {
  ticket: SantaStampTicket;
  assetsBaseUrl?: string;
}): string {
  const { ticket } = params;
  const topRight = ticket.showApprovedSeal
    ? `<span class="dm-approved-seal" style="display: inline-block; padding: 6px 11px; border: 2px solid #045736; border-radius: 8px; background-color: #ECFDF5; color: #045736; font-size: 11px; font-weight: 900; letter-spacing: 0.06em; text-transform: uppercase;">&#10003; SANTA APPROVED</span>`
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

  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#FFFBF3" class="dm-ticket" style="margin: 0 0 22px 0; background-color: #FFFBF3; border: 2px dashed #1F1210; border-radius: 14px; border-collapse: separate;">
    <tr>
      <td bgcolor="#FFFBF3" class="dm-ticket-cell" style="padding: 16px 18px; background-color: #FFFBF3; border-radius: 12px;">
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
  cellPad: string
): string {
  const glyph = STICKER_GLYPH_MAP[card.icon];
  const glyphInner =
    card.icon === 'bnpl'
      ? glyph.html
      : `<span style="font-size: 24px; line-height: 44px;">${glyph.html}</span>`;
  const darkClasses = TILE_DARK_CLASS_MAP[card.bgColor.toUpperCase()] ?? {
    tile: 'dm-tile-rose',
    code: 'dm-tile-code-rose',
  };
  return `<td width="50%" valign="top" class="stack-col" style="padding: ${cellPad};">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${card.bgColor}" class="${darkClasses.tile}" style="background-color: ${card.bgColor}; ${TACTILE_BORDER} border-radius: 14px; box-shadow: 3px 3px 0 #1F1210; border-collapse: separate;">
      <tr>
        <td style="padding: 13px;">
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
            <tr>
              <td width="68" valign="top" style="width: 68px; min-width: 68px; padding-right: 12px;">
                <table role="presentation" cellpadding="0" cellspacing="0" border="0" style="border-collapse: separate;">
                  <tr>
                    <td align="center" valign="middle" bgcolor="${glyph.bg}" class="dm-glyph-${card.icon}" style="width: 56px; min-width: 56px; height: 48px; padding: 0 4px; border-radius: 12px; background-color: ${glyph.bg}; border: 2px solid #1F1210; box-shadow: 2px 2px 0 #1F1210; white-space: nowrap;">${glyphInner}</td>
                  </tr>
                </table>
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
  assetsBaseUrl?: string;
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
          ${renderStickerCardCell(left, '0 6px 0 0')}
          ${renderStickerCardCell(right, '0 0 0 6px')}
        </tr>
      </table>`);
    } else {
      rows.push(`<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin: 0 0 ${marginBottom} 0;">
        <tr>${renderStickerCardCell(left, '0')}</tr>
      </table>`);
    }
  }
  return `${heading}${rows.join('')}`;
}

export function renderTactileCtaHtml(params: {
  ctaLabel: string;
  ctaUrl: string;
  assetsBaseUrl?: string;
  primaryColor: string;
}): string {
  const bg = escapeHtmlAttribute(params.primaryColor);
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin: 6px 0 18px 0; border-collapse: separate;">
    <tr>
      <td class="dm-cta" bgcolor="${bg}" style="background-color: ${bg}; background-image: linear-gradient(${bg}, ${bg}); border-radius: 999px; ${TACTILE_BORDER} box-shadow: 4px 4px 0 #1F1210; mso-padding-alt: 14px 26px;">
        <a href="${escapeHtmlAttribute(params.ctaUrl)}" style="display: inline-block; padding: 14px 24px; font-size: 15px; font-weight: 900; color: #FFFFFF; text-decoration: none; line-height: 22px;">
          ${wrapGmailWhite(`<span style="vertical-align: middle;">${escapeHtmlText(params.ctaLabel)}</span>`)}
          <span style="display: inline-block; vertical-align: middle; margin-left: 8px; padding: 1px 7px; border-radius: 999px; background-color: #F7C948; color: #1F1210; font-size: 14px; font-weight: 900; line-height: 20px;">&rarr;</span>
        </a>
      </td>
    </tr>
  </table>`;
}
