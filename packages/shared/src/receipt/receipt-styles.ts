import { getReceiptContrastColor } from './receipt-colors';
import { RECEIPT_NAIRA_FONT_DATA_URI } from './receipt-naira-font';
import type { ReceiptStatusConfig } from './receipt-status';

export interface ReceiptStyleParams {
  brandPrimary: string;
  brandLight: string;
  brandCardBorder: string;
  statusConfig: ReceiptStatusConfig;
}

const SANS_STACK =
  "'Inter Naira', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif";
const MONO_STACK =
  "'Inter Naira', 'SF Mono', ui-monospace, Menlo, Monaco, Consolas, monospace";

export function getReceiptStyles({
  brandPrimary,
  brandLight,
  brandCardBorder,
  statusConfig,
}: ReceiptStyleParams): string {
  const bannerFg = getReceiptContrastColor(brandPrimary);
  const isLightBanner = bannerFg === '#0f172a';
  const bannerMuted = isLightBanner
    ? 'rgba(15, 23, 42, 0.78)'
    : 'rgba(255, 255, 255, 0.90)';
  const bannerPillBg = isLightBanner
    ? 'rgba(15, 23, 42, 0.12)'
    : 'rgba(255, 255, 255, 0.20)';
  const bannerOrb = isLightBanner
    ? 'rgba(15, 23, 42, 0.06)'
    : 'rgba(255, 255, 255, 0.11)';

  return `
  @font-face {
    font-family: 'Inter Naira';
    src: url('${RECEIPT_NAIRA_FONT_DATA_URI}') format('woff2');
    font-style: normal;
    font-weight: 100 900;
    unicode-range: U+20A6;
  }

  @page { size: A4; margin: 0; }
  * { margin: 0; padding: 0; box-sizing: border-box; }
  html, body { width: 210mm; background: #faf6f0; }
  body {
    font-family: ${SANS_STACK};
    color: #18181b;
    background: #faf6f0;
    font-size: 13px;
    line-height: 1.5;
    -webkit-print-color-adjust: exact;
    print-color-adjust: exact;
  }

  /* Avoid fixed 297mm flex heights or overflow:hidden on .ticket: Chromium's
     print layout treats monolithic flex children as unbreakable and can push
     the entire ticket onto page 2, leaving page 1 blank. */
  .page { background: #faf6f0; width: 210mm; padding: 18px 20px 22px; position: relative; }
  .ticket { background: #fff; border: 2px solid #18181b; border-radius: 22px; box-shadow: 5px 5px 0 ${brandPrimary}; }

  .header {
    position: relative;
    overflow: hidden;
    display: flex;
    justify-content: space-between;
    align-items: flex-start;
    gap: 20px;
    padding: 22px 26px 20px;
    background: ${brandPrimary};
    color: ${bannerFg};
    border-radius: 20px 20px 0 0;
    border-bottom: 2px solid #18181b;
  }
  .header::before { content: ''; position: absolute; width: 200px; height: 200px; border-radius: 50%; background: ${bannerOrb}; top: -85px; right: -35px; pointer-events: none; }
  .header::after { content: ''; position: absolute; width: 120px; height: 120px; border-radius: 50%; background: ${bannerOrb}; bottom: -65px; left: 28%; pointer-events: none; }
  .header-doodle { position: absolute; left: 34%; bottom: 10px; width: 210px; height: 70px; color: ${bannerFg}; opacity: 0.17; pointer-events: none; z-index: 0; }
  .header-doodle svg { width: 100%; height: 100%; display: block; }
  .header-brand, .doc-meta { position: relative; z-index: 1; }
  .logo-frame { display: inline-flex; align-items: center; background: #fff; padding: 6px 14px; border: 2px solid #18181b; border-radius: 14px; box-shadow: 3px 3px 0 rgba(24, 24, 27, 0.18); margin-bottom: 8px; }
  .logo-img { max-height: 36px; max-width: 155px; object-fit: contain; display: block; }
  .logo-svg svg { height: 34px; width: auto; max-width: 155px; display: block; }
  .logo-fallback { font-family: ${SANS_STACK}; font-size: 20px; font-weight: 900; color: ${bannerFg}; letter-spacing: -0.4px; line-height: 1.2; }
  .logo-frame-verified + .logo-fallback { display: none; }
  .merchant-contact { margin-top: 4px; font-size: 11.5px; color: ${bannerMuted}; line-height: 1.45; }
  .merchant-contact strong { color: ${bannerFg}; font-weight: 700; }

  .doc-meta { text-align: right; flex-shrink: 0; }
  .doc-title { font-family: ${SANS_STACK}; font-size: 26px; font-weight: 900; color: ${bannerFg}; letter-spacing: -0.6px; line-height: 1.1; }
  .doc-number { display: inline-block; margin-top: 7px; padding: 4px 12px; border-radius: 999px; background: ${bannerPillBg}; font-family: ${MONO_STACK}; font-size: 11.5px; font-weight: 700; color: ${bannerFg}; }
  .doc-date { font-size: 11.5px; color: ${bannerMuted}; margin-top: 6px; font-weight: 600; }
  .status-badge { display: inline-flex; align-items: center; gap: 6px; margin-top: 8px; padding: 4px 13px; font-size: 10.5px; font-weight: 900; letter-spacing: 1.1px; text-transform: uppercase; border-radius: 999px; color: #18181b; background: #fff; border: 1.5px solid #18181b; }
  .status-dot { display: inline-block; width: 7px; height: 7px; border-radius: 50%; background: ${statusConfig.color}; }

  .content { padding: 22px 26px 20px; position: relative; z-index: 1; }

  .info-grid { display: flex; gap: 28px; margin-bottom: 18px; }
  .info-col { flex: 1; }
  .info-col-right { text-align: right; }
  .info-label { font-size: 10px; font-weight: 900; text-transform: uppercase; letter-spacing: 1.3px; color: ${brandPrimary}; margin-bottom: 4px; }
  .info-name { font-size: 16px; font-weight: 900; color: #18181b; margin-bottom: 2px; letter-spacing: -0.2px; }
  .info-for-customer { font-size: 13.5px; font-weight: 700; color: #3f3f46; margin-bottom: 4px; }
  .info-detail { font-size: 12px; color: #71717a; line-height: 1.5; }

  .ticket-divider { position: relative; border-top: 2px dashed #e4ddd3; margin: 4px -26px 20px; }
  .ticket-divider::before, .ticket-divider::after {
    content: '';
    position: absolute;
    top: -11px;
    width: 11px;
    height: 22px;
    background: #faf6f0;
    border: 2px solid #18181b;
  }
  .ticket-divider::before { left: -2px; border-left: 0; border-radius: 0 22px 22px 0; }
  .ticket-divider::after { right: -2px; border-right: 0; border-radius: 22px 0 0 22px; }

  .items-wrapper { position: relative; }
  .watermark {
    position: absolute;
    top: 38%;
    left: 44%;
    transform: translate(-50%, -50%) rotate(-18deg);
    font-family: ${SANS_STACK};
    font-size: 44px;
    font-weight: 900;
    letter-spacing: 6px;
    color: ${statusConfig.watermark};
    border: 2.5px dashed ${statusConfig.wmBorder};
    border-radius: 999px;
    padding: 6px 24px;
    pointer-events: none;
    white-space: nowrap;
    z-index: 0;
    opacity: 0.7;
    user-select: none;
  }

  .items-table thead { display: table-header-group; }
  .items-table tr, .bank-grid, .summary, .footer-area { break-inside: avoid; }
  .items-table { width: 100%; border-collapse: separate; border-spacing: 0; margin-bottom: 16px; position: relative; z-index: 1; }
  .items-table thead th {
    font-size: 10px;
    font-weight: 900;
    text-transform: uppercase;
    letter-spacing: 1px;
    text-align: left;
    color: #18181b;
    padding: 10px 8px;
    background: #faf6f0;
  }
  .items-table thead th:first-child { padding-left: 12px; border-radius: 12px 0 0 12px; }
  .items-table thead th:last-child { padding-right: 12px; border-radius: 0 12px 12px 0; }
  .items-table tbody td { padding: 12px 8px; font-size: 13px; color: #3f3f46; border-bottom: 1px dashed #ebe5dc; vertical-align: top; }
  .items-table tbody tr.zebra td { background: #fdfbf8; }
  .cell-num { width: 30px; color: #a1a1aa; text-align: center; font-weight: 800; font-size: 12px; }
  .cell-item { font-weight: 800; color: #18181b; word-break: break-word; }
  .cell-item-description { margin-top: 3px; font-size: 11.5px; line-height: 1.4; font-weight: 500; color: #71717a; }
  .cell-line-meta { margin-top: 3px; font-size: 11px; line-height: 1.4; font-weight: 500; color: #71717a; }
  .cell-qty { text-align: center; white-space: nowrap; padding-right: 12px; font-weight: 700; color: #3f3f46; }
  .cell-price { text-align: right; white-space: nowrap; font-family: ${MONO_STACK}; font-size: 12.5px; padding-right: 12px; color: #52525b; }
  .cell-total { text-align: right; white-space: nowrap; font-family: ${MONO_STACK}; font-size: 12.5px; font-weight: 800; color: #18181b; padding-right: 12px; }

  .summary { display: flex; justify-content: flex-end; margin-bottom: 20px; position: relative; z-index: 1; }
  .summary-inner { width: 270px; background: #fff; }
  .sum-row { display: flex; justify-content: space-between; align-items: baseline; padding: 4px 4px; font-size: 13px; color: #71717a; }
  .sum-row span:last-child { font-family: ${MONO_STACK}; font-size: 13px; font-weight: 700; color: #18181b; }
  .sum-divider { border-top: 1.5px dashed #e4ddd3; margin: 7px 0; }
  .sum-total { font-size: 16px; font-weight: 900; color: #18181b; padding: 4px 4px; }
  .sum-total span:last-child { font-family: ${MONO_STACK}; font-size: 16px; font-weight: 900; color: #18181b; }
  .sum-paid { padding-top: 6px; }
  .sum-due {
    font-size: 14.5px;
    font-weight: 900;
    margin-top: 8px;
    padding: 10px 14px;
    background: #faf6f0;
    border: 1.5px solid #18181b;
    border-radius: 14px;
    box-shadow: 3px 3px 0 ${brandPrimary};
    color: #18181b;
  }
  .sum-due span:last-child { font-family: ${MONO_STACK}; font-size: 15px; }

  .section-block { margin-bottom: 16px; }
  .section-label { font-size: 10px; font-weight: 900; text-transform: uppercase; letter-spacing: 1.4px; color: ${brandPrimary}; margin-bottom: 10px; }
  .cell-fulfillment-grid { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 6px; }
  .fulfillment-grid { display: flex; flex-wrap: wrap; gap: 8px; }
  .fulfillment-item { display: inline-flex; align-items: center; gap: 6px; border: 1px solid ${brandCardBorder}; border-radius: 999px; background: ${brandLight}; padding: 3px 10px; }
  .fulfillment-key { font-size: 9px; font-weight: 900; color: ${brandPrimary}; text-transform: uppercase; letter-spacing: 0.6px; }
  .fulfillment-val { font-family: ${MONO_STACK}; font-size: 11px; font-weight: 700; color: #18181b; }

  .tx-table { width: 100%; border-collapse: collapse; font-size: 11.5px; }
  .tx-table th { font-size: 9.5px; font-weight: 800; text-transform: uppercase; letter-spacing: 0.6px; color: #71717a; padding: 7px 10px; text-align: left; border-bottom: 1.5px dashed #e4ddd3; }
  .tx-table td { padding: 8px 10px; color: #3f3f46; border-bottom: 1px solid #f4f1ec; }

  .bank-grid { display: flex; gap: 14px; }
  .bank-card { flex: 1; background: #faf6f0; border: 1.5px solid #18181b; border-radius: 16px; padding: 14px 16px; }
  .bank-card-accent { background: ${brandLight}; }
  .bank-label { font-size: 11px; font-weight: 900; color: #18181b; margin-bottom: 3px; text-transform: uppercase; letter-spacing: 0.5px; }
  .bank-row { display: flex; justify-content: space-between; align-items: center; gap: 10px; padding: 4px 0; }
  .bank-key { font-size: 10.5px; color: #71717a; font-weight: 600; }
  .bank-val { font-size: 11.5px; font-weight: 800; color: #18181b; text-align: right; }
  .bank-acct {
    font-family: ${MONO_STACK};
    font-size: 14px;
    font-weight: 900;
    letter-spacing: 0.8px;
    color: ${brandPrimary};
    background: #fff;
    border: 1.5px solid #18181b;
    border-radius: 10px;
    padding: 3px 10px;
  }
  .bank-hint { font-size: 10.5px; color: #71717a; margin-bottom: 10px; }
  .bank-contact { display: flex; align-items: center; flex-wrap: wrap; gap: 6px; margin-top: 10px; padding-top: 9px; border-top: 1.5px dashed #d6cfc4; }

  .qr-block { text-align: center; margin: 14px 0; }
  .qr-block img { border: 1.5px solid #18181b; border-radius: 14px; padding: 6px; background: #fff; }
  .qr-caption { font-size: 10px; color: #71717a; margin-top: 5px; text-transform: uppercase; letter-spacing: 1.2px; font-weight: 800; }

  .footer-area { margin-top: 20px; padding-top: 16px; text-align: center; border-top: 1.5px dashed #e4ddd3; }
  .footer-row { display: flex; align-items: center; justify-content: center; flex-wrap: wrap; gap: 8px; font-size: 11px; color: #52525b; margin-bottom: 8px; }
  .footer-row a { color: ${brandPrimary}; text-decoration: none; font-weight: 700; }
  .footer-item { display: inline-flex; align-items: center; gap: 4px; background: #faf6f0; border: 1px solid #e4ddd3; border-radius: 999px; padding: 4px 10px; }
  .footer-icon { display: inline-flex; align-items: center; }
  .footer-email-icon { display: inline-flex; align-items: center; color: ${brandPrimary}; }
  .footer-sep { display: none; }
  .terms { font-size: 10.5px; color: #71717a; margin-bottom: 8px; }
  .terms a { color: ${brandPrimary}; text-decoration: none; font-weight: 700; }
  .terms-block { margin: 10px 0 10px; padding: 11px 14px; background: #faf6f0; border: 1px solid #e4ddd3; border-radius: 12px; text-align: left; }
  .terms-label { font-size: 9.5px; font-weight: 900; text-transform: uppercase; letter-spacing: 1px; color: #18181b; margin-bottom: 4px; }
  .terms-text { font-size: 9.5px; color: #71717a; line-height: 1.5; }
  .terms-link { font-size: 9.5px; margin-top: 4px; }
  .terms-link a { color: ${brandPrimary}; text-decoration: none; font-weight: 700; }
  .powered { font-size: 10px; color: #a1a1aa; font-weight: 800; text-transform: uppercase; letter-spacing: 2px; margin-top: 8px; }
`;
}
