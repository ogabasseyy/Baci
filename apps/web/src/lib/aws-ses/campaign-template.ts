import { OGABASSEY_MERCHANT_ID } from '@/config/ogabassey';
import { escapeHtmlAttribute } from '@/lib/sanitize';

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
      `href="$1${escapeHtmlAttribute(params)}$2"`
    ),
    text: text.replace(
      /(https:\/\/ogabassey\.com(?:\/black-friday|\/)?)(#wishes)?(?=\s|$)/g,
      `$1${params}$2`
    ),
  };
}
