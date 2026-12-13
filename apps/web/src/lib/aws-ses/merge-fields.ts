import { OGABASSEY_MERCHANT_ID } from '@/config/ogabassey';
import { getSafeHttpUrl } from '@/lib/email-templates/shared';
import { escapeHtmlAttribute, escapeHtmlText } from '@/lib/sanitize';

export interface EmailMergeContext {
  recipientEmail?: string | null;
  recipientName?: string | null;
  storeName?: string | null;
  unsubscribeUrl?: string | null;
  wishedProduct?: string | null;
  approvedPrice?: string | null;
  savingsAmount?: string | null;
}

const DEFAULT_UNSUBSCRIBE_URL = 'https://ogabassey.com/unsubscribe';

const MERGE_TOKEN_REGEX =
  /\{\{(first_name|full_name|email|store_name|wished_product|approved_price|savings_amount|unsubscribe_url)\}\}/g;

export function resolveFirstName(recipientName?: string | null): string {
  const trimmed = recipientName?.trim();
  if (!trimmed) {
    return 'there';
  }
  const [firstToken] = trimmed.split(/\s+/);
  return firstToken || 'there';
}

function buildResolvedTokens(context: EmailMergeContext) {
  const safeUnsubscribeUrl =
    getSafeHttpUrl(context.unsubscribeUrl ?? undefined) ??
    DEFAULT_UNSUBSCRIBE_URL;

  const textValues: Record<string, string> = {
    first_name: resolveFirstName(context.recipientName),
    full_name: context.recipientName?.trim() || 'Valued Customer',
    email: context.recipientEmail?.trim() || '',
    store_name: context.storeName?.trim() || 'Ogabassey',
    wished_product: context.wishedProduct?.trim() || '',
    approved_price: context.approvedPrice?.trim() || '',
    savings_amount: context.savingsAmount?.trim() || '',
    unsubscribe_url: safeUnsubscribeUrl,
  };

  const htmlValues: Record<string, string> = {
    first_name: escapeHtmlText(textValues.first_name),
    full_name: escapeHtmlText(textValues.full_name),
    email: escapeHtmlText(textValues.email),
    store_name: escapeHtmlText(textValues.store_name),
    wished_product: escapeHtmlText(textValues.wished_product),
    approved_price: escapeHtmlText(textValues.approved_price),
    savings_amount: escapeHtmlText(textValues.savings_amount),
    unsubscribe_url: escapeHtmlAttribute(safeUnsubscribeUrl),
  };

  return { textValues, htmlValues };
}

function replaceTokens(input: string, values: Record<string, string>): string {
  return input.replace(MERGE_TOKEN_REGEX, (match, key: string) =>
    Object.hasOwn(values, key) ? values[key] : match
  );
}

export function renderEmailMergeFields(
  template: { subject: string; html: string; text: string },
  context: EmailMergeContext
): { subject: string; html: string; text: string } {
  const { textValues, htmlValues } = buildResolvedTokens(context);

  const subject = replaceTokens(template.subject, textValues)
    .replace(/[\r\n]+/g, ' ')
    .trim();

  return {
    subject,
    html: replaceTokens(template.html, htmlValues),
    text: replaceTokens(template.text, textValues),
  };
}

// These two pre-scheduled campaigns have immutable, signed bodies. Tag only
// their original first-party links before merging any recipient data.
const lockedBatches = new Map([
  ['8a3d3d26-7eca-509c-9d5a-08f9f40b133a', '4_8a3d3d26'],
  ['01af0085-36bb-5e56-888e-440779973605', '5_01af0085'],
]);
export function campaignTemplate(
  merchantId: string,
  campaign: {
    id: string;
    subject: string;
    html_body: string;
    text_body: string;
  }
) {
  const { subject, html_body: html, text_body: text } = campaign;
  const batch =
    merchantId === OGABASSEY_MERCHANT_ID
      ? lockedBatches.get(campaign.id)
      : undefined;
  if (!batch) return { subject, html, text };
  const params =
    '?utm_source=ogabassey&utm_medium=email&utm_campaign=santa_2026&utm_content=' +
    batch;
  return {
    subject,
    html: html.replace(
      /href="(https:\/\/ogabassey\.com(?:\/black-friday|\/)?)(#wishes)?"/g,
      `href="$1${params.replaceAll('&', '&amp;')}$2"`
    ),
    text: text.replace(
      /(https:\/\/ogabassey\.com(?:\/black-friday|\/)?)(#wishes)?(?=\s|$)/g,
      `$1${params}$2`
    ),
  };
}
