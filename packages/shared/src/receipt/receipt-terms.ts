import { sanitizeHtmlToPlainText } from '../lib/sanitize-html-text';
import { escapeHtml } from './escape-html';
import type {
  ReceiptMerchant,
  ReceiptOptions,
  ReceiptPolicyLinks,
} from './types';

function parseStoreUrl(rawStoreUrl: string | undefined): URL | null {
  const trimmed = rawStoreUrl?.trim();
  if (!trimmed) {
    return null;
  }

  const hasExplicitScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed);
  const hasSchemeLikePrefix = /^[a-z][a-z0-9+.-]*:/i.test(trimmed);
  const isBareHostWithPort = /^[a-z0-9.-]+:\d+(?:[/?#].*)?$/i.test(trimmed);
  if (hasSchemeLikePrefix && !(hasExplicitScheme || isBareHostWithPort)) {
    return null;
  }

  try {
    const parsed = new URL(hasExplicitScheme ? trimmed : `https://${trimmed}`);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function renderReceiptPolicyLinks(storeUrl: string | undefined): string {
  const parsed = parseStoreUrl(storeUrl);
  if (!parsed) return '';

  const pathPrefix =
    parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1'
      ? parsed.pathname.replace(/\/+$/, '')
      : '';
  const base = escapeHtml(`${parsed.origin}${pathPrefix}`);
  return `<div class="footer-row"><a href="${base}/terms">Terms &amp; Conditions</a><a href="${base}/returns">Return Policy</a></div>`;
}

export function renderOptionalReceiptPolicyLinks(
  policies: ReceiptPolicyLinks | undefined
): string {
  const links: string[] = [];
  const policiesWithLabels = [
    [policies?.warranty, 'Warranty Policy'],
    [policies?.returns, 'Return Policy'],
  ] as const;
  for (const [href, label] of policiesWithLabels) {
    if (!href) continue;
    const url = parseStoreUrl(href);
    if (!url || url.username || url.password) continue;
    links.push(`<a href="${escapeHtml(url.href)}">${label}</a>`);
  }
  return links.length
    ? `<div class="footer-row receipt-policies">${links.join('<span class="footer-sep">&middot;</span>')}</div>`
    : '';
}

export function renderTermsHtml(
  merchant: ReceiptMerchant,
  options: ReceiptOptions
): string {
  const rawTerms = merchant.pages?.terms;
  const storeUrl = parseStoreUrl(options.storeUrl);
  const termsUrl = storeUrl ? `${storeUrl.origin}/terms` : null;
  if (termsUrl) {
    return `<div class="terms-block"><div class="terms-label">Terms and Conditions</div><div class="terms-text">By shopping with us, you agree to our terms and conditions and return policies stated below.</div><div class="terms-link"><a href="${escapeHtml(termsUrl)}">${escapeHtml(termsUrl)}</a></div></div>`;
  }

  if (!rawTerms) {
    return '';
  }

  const plainTerms = sanitizeHtmlToPlainText(rawTerms);
  if (!plainTerms) {
    return '';
  }

  const truncated =
    plainTerms.length > 500 ? `${plainTerms.slice(0, 497)}...` : plainTerms;
  return `<div class="terms-block"><div class="terms-label">Terms and Conditions</div><div class="terms-text">${escapeHtml(truncated)}</div></div>`;
}
