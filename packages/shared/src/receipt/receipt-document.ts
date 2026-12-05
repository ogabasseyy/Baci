import { escapeHtml } from './escape-html';
import { normalizeBillingCompanyName } from './normalize-billing-company-name';
import { renderReceiptIndustryIllustration } from './receipt-industry-illustration';
import type { ReceiptStatusConfig } from './receipt-status';
import { getReceiptStyles } from './receipt-styles';
import type { ReceiptMerchant, ReceiptOrder } from './types';

export interface ReceiptDocumentParams {
  order: ReceiptOrder;
  merchant: ReceiptMerchant;
  addressParts: string[];
  bankDetailsHtml: string;
  complianceNote?: string;
  brandCardBorder: string;
  brandLight: string;
  brandPrimary: string;
  contactEmail: string | null;
  contactPhone: string | null;
  dateStr: string;
  docTitle: string;
  isPaid: boolean;
  isProforma: boolean;
  isReceipt: boolean;
  itemRows: string;
  logoHtml: string;
  invoiceTermsHtml: string;
  vatBreakdownHtml: string;
  paymentHistoryHtml: string;
  policyLinksHtml: string;
  qrHtml: string;
  socialItems: string[];
  statusConfig: ReceiptStatusConfig;
  summaryLines: string[];
  termsHtml: string;
  timeStr: string;
}

export function renderReceiptDocument(params: ReceiptDocumentParams): string {
  const {
    order,
    merchant,
    addressParts,
    bankDetailsHtml,
    brandCardBorder,
    brandLight,
    brandPrimary,
    contactEmail,
    contactPhone,
    dateStr,
    docTitle,
    isPaid,
    isProforma,
    isReceipt,
    itemRows,
    logoHtml,
    invoiceTermsHtml,
    vatBreakdownHtml,
    paymentHistoryHtml,
    policyLinksHtml,
    qrHtml,
    socialItems,
    statusConfig,
    summaryLines,
    termsHtml,
    timeStr,
  } = params;
  const footerHtml = renderFooterHtml(contactEmail, socialItems);
  const rcNumber = merchant.cac_rc_number?.trim();
  const tin = merchant.tax_identification_number?.trim();
  const registrationHtml =
    rcNumber || tin
      ? `<div class="merchant-registration">${rcNumber ? `<strong>RC: ${escapeHtml(rcNumber)}</strong>` : ''}${tin ? `<strong>TIN: ${escapeHtml(tin)}</strong>` : ''}</div>`
      : '';
  const paymentMethodLabel = formatReceiptPaymentMethod(
    order.payment_method,
    isPaid
  );

  const buyerPhone = order.customer_phone?.trim();
  const billedCompany = normalizeBillingCompanyName(order.billing_company_name);
  const billedCustomer = order.customer_name?.trim() || '';
  const billedToNameHtml = billedCompany
    ? `<div class="info-name">${escapeHtml(billedCompany)}</div>${billedCustomer ? `<div class="info-for-customer">for ${escapeHtml(billedCustomer)}</div>` : ''}`
    : `<div class="info-name">${escapeHtml(billedCustomer)}</div>`;

  const footer = `<div class="footer-area">
    ${footerHtml}
    ${policyLinksHtml}
    <div class="powered">Powered by Baci &middot; usebaci.com</div>
  </div>`;

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=794">
<style>${getReceiptStyles({
    brandPrimary,
    brandLight,
    brandCardBorder,
    statusConfig,
  })}</style>
</head>
<body class="billing-document">
<div class="billing-page-end print-page-end">${footer}</div>
<div class="watermark print-watermark">${statusConfig.label}</div>
<div class="page">
  <table class="ticket billing-pages" role="presentation"><thead><tr><td>
    <div class="header">
      ${renderReceiptIndustryIllustration(merchant.business_type)}
      <div class="header-brand">
        ${logoHtml}
        <div class="merchant-contact">
          ${merchant.business_address ? `<div>${escapeHtml(merchant.business_address)}</div>` : ''}
          ${contactPhone ? `<div>${escapeHtml(contactPhone)}</div>` : ''}
          ${contactEmail ? `<div>${escapeHtml(contactEmail)}</div>` : ''}
          ${registrationHtml}
        </div>
      </div>
      <div class="doc-meta">
        <div class="doc-title">${docTitle}</div>
        <div class="doc-number">#${escapeHtml(order.order_number)}</div>
        <div class="doc-date">${timeStr ? `${dateStr} &middot; ${timeStr}` : dateStr}</div>
        <div class="status-badge"><span class="status-dot"></span>${statusConfig.label}</div>
      </div>
    </div>
    </td></tr></thead><tbody><tr><td>
    <div class="content">

    <div class="info-grid">
      <div class="info-col">
        <div class="info-label">Billed To</div>
        ${billedToNameHtml}
        <div class="info-detail">
          ${addressParts.map((part) => `<div>${escapeHtml(part)}</div>`).join('')}
          ${buyerPhone ? `<div>Phone: ${escapeHtml(buyerPhone)}</div>` : ''}
          ${order.customer_email ? `<div>${escapeHtml(order.customer_email)}</div>` : ''}
        </div>
      </div>
      <div class="info-col info-col-right">
        <div class="info-label">${isReceipt ? 'Receipt Info' : isProforma ? 'Proforma Info' : 'Invoice Info'}</div>
        <div class="info-name">${escapeHtml(paymentMethodLabel)}</div>
        <div class="info-detail">
          <div>${docTitle} #${escapeHtml(order.order_number)}</div>
          <div>${dateStr}</div>
          ${order.is_credit_order ? '<div style="color:#d97706;font-weight:600;">Credit Order</div>' : ''}
        </div>
      </div>
    </div>

    <div class="ticket-divider"></div>

    <div class="items-wrapper">
      <div class="watermark">${statusConfig.label}</div>
      <table class="items-table">
        <thead>
          <tr>
            <th style="text-align:center;">#</th>
            <th>Item</th>
            <th style="text-align:center;">Qty</th>
            <th style="text-align:right;">Price</th>
            <th style="text-align:right;">Total</th>
          </tr>
        </thead>
        <tbody>
          ${itemRows}
        </tbody>
      </table>
      ${isProforma && order.items.length ? '<div class="end-of-items">End of items</div>' : ''}

      <div class="summary">
        <div class="summary-inner">
          ${summaryLines.join('\n          ')}
        </div>
      </div>
    </div>

    ${invoiceTermsHtml}
    ${vatBreakdownHtml}
    ${params.complianceNote ? `<div class="section-block">${escapeHtml(params.complianceNote)}</div>` : ''}
    ${paymentHistoryHtml}
    ${bankDetailsHtml}
    ${qrHtml}

      ${termsHtml}</div></td></tr></tbody><tfoot><tr><td><div class="billing-page-end">
      ${footer}
    </div></td></tr></tfoot></table>
</div>
</body>
</html>`;
}

export function formatReceiptPaymentMethod(
  paymentMethod: string | null,
  isPaid: boolean
) {
  if (!isPaid) {
    return 'Pending';
  }

  const normalizedMethod = paymentMethod?.trim().toLowerCase();
  // Invoice and Pay for Me describe how payment was requested.
  if (
    !normalizedMethod ||
    normalizedMethod === 'invoice' ||
    normalizedMethod === 'payforme'
  ) {
    return 'Verified';
  }

  if (normalizedMethod === 'imported' || normalizedMethod === 'bank_transfer') {
    return 'Bank Transfer';
  }

  if (normalizedMethod === 'transfer' || normalizedMethod === 'bank-transfer') {
    return 'Bank Transfer';
  }

  return formatSentenceCasePaymentMethod(paymentMethod) || 'Verified';
}

function formatSentenceCasePaymentMethod(paymentMethod: string | null) {
  const normalized = paymentMethod?.trim().replace(/[_-]+/g, ' ');
  if (!normalized) {
    return '';
  }

  if (normalized.toLowerCase() === 'pos') {
    return 'POS';
  }

  const lowerCaseLabel = normalized.toLowerCase();
  return lowerCaseLabel.charAt(0).toUpperCase() + lowerCaseLabel.slice(1);
}

function renderFooterHtml(
  contactEmail: string | null,
  socialItems: string[]
): string {
  const allItems: string[] = [];
  if (contactEmail) {
    allItems.push(
      `<span class="footer-item"><span class="footer-email-icon"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="4" width="20" height="16" rx="2"/><path d="m22 7-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 7"/></svg></span><a href="mailto:${escapeHtml(contactEmail)}">${escapeHtml(contactEmail)}</a></span>`
    );
  }
  allItems.push(...socialItems);
  return allItems.length > 0
    ? `<div class="footer-row footer-contacts">${allItems.join('')}</div>`
    : '';
}
