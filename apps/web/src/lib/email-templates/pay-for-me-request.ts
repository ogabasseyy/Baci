import { formatPayForMeRequesterDisplayName } from '@baci/shared';
import { escapeHtmlText } from '@/lib/sanitize';

export interface PayForMeRequestEmailData {
  requesterName: string;
  payerName?: string | null;
  note?: string | null;
  orderNumber: string;
  amountFormatted: string;
  storeName: string;
  payForMeLinkUrl: string;
  items: Array<{ name: string; quantity: number; priceFormatted: string }>;
  expiresAtLabel?: string;
}

/**
 * Generates PII-safe HTML email sent directly to a friend when the shopper
 * enters their email in "Pay for Me". Never exposes requester email, phone,
 * or delivery address.
 */
export function generatePayForMeRequestEmail(
  data: PayForMeRequestEmailData
): string {
  const requester = escapeHtmlText(
    formatPayForMeRequesterDisplayName(data.requesterName)
  );
  const storeName = escapeHtmlText(data.storeName);
  const payerGreeting = data.payerName?.trim()
    ? `Hi ${escapeHtmlText(data.payerName.trim())},`
    : 'Hello,';
  const safeOrderNum = escapeHtmlText(data.orderNumber);
  const safeAmount = escapeHtmlText(data.amountFormatted);
  const safeUrl = escapeHtmlText(data.payForMeLinkUrl);
  const safeNote = data.note?.trim() ? escapeHtmlText(data.note.trim()) : null;
  const safeExpiry = data.expiresAtLabel
    ? escapeHtmlText(data.expiresAtLabel)
    : null;

  const itemsHtml = data.items
    .map(
      (item) => `
        <tr>
          <td style="padding:10px 0;border-bottom:1px solid #eceef2;color:#111827;font-size:14px;">
            ${escapeHtmlText(item.name)} <span style="color:#6b7280;">&times; ${item.quantity}</span>
          </td>
          <td style="padding:10px 0;border-bottom:1px solid #eceef2;color:#111827;font-size:14px;text-align:right;font-weight:600;">
            ${escapeHtmlText(item.priceFormatted)}
          </td>
        </tr>`
    )
    .join('');

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>${requester} wants you to pay for their order on ${storeName}</title>
</head>
<body style="margin:0;padding:0;background-color:#f5f6f8;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#111827;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="padding:32px 16px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:560px;background:#ffffff;border-radius:16px;border:1px solid #e5e7eb;overflow:hidden;">
          <tr>
            <td style="padding:28px 28px 20px;">
              <p style="margin:0 0 8px;font-size:12px;font-weight:700;text-transform:uppercase;letter-spacing:0.08em;color:#6b7280;">
                Pay for Me Request &middot; ${storeName}
              </p>
              <h1 style="margin:0 0 12px;font-size:22px;line-height:1.3;color:#111827;">
                ${requester} wants you to pay for their order
              </h1>
              <p style="margin:0 0 16px;font-size:15px;line-height:1.6;color:#374151;">
                ${payerGreeting} ${requester} shared a secure payment request for Order <strong>#${safeOrderNum}</strong>. You can choose to <strong>Pay in Full</strong> or <strong>Pay in Installments</strong>.
              </p>
              ${
                safeNote
                  ? `<div style="margin:0 0 20px;padding:14px 16px;background:#f9fafb;border-left:3px solid #111827;border-radius:8px;font-size:14px;color:#374151;">
                      &ldquo;${safeNote}&rdquo;
                    </div>`
                  : ''
              }
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin:0 0 20px;">
                ${itemsHtml}
                <tr>
                  <td style="padding:14px 0 4px;font-size:15px;font-weight:700;color:#111827;">Amount to Pay</td>
                  <td style="padding:14px 0 4px;font-size:18px;font-weight:700;color:#111827;text-align:right;">${safeAmount}</td>
                </tr>
              </table>
              <div style="text-align:center;margin:24px 0 16px;">
                <a href="${safeUrl}" style="display:inline-block;padding:14px 28px;background:#111827;color:#ffffff;text-decoration:none;font-size:15px;font-weight:700;border-radius:10px;">
                  View &amp; Pay Order
                </a>
              </div>
              <p style="margin:0;font-size:12px;line-height:1.5;color:#6b7280;text-align:center;">
                ${safeExpiry ? `This payment link expires on ${safeExpiry}. ` : ''}If the button does not work, copy this link into your browser:<br />
                <a href="${safeUrl}" style="color:#111827;word-break:break-all;">${safeUrl}</a>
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

export function generatePayForMeRequestText(
  data: PayForMeRequestEmailData
): string {
  const requester = formatPayForMeRequesterDisplayName(data.requesterName);
  const greeting = data.payerName?.trim()
    ? `Hi ${data.payerName.trim()},`
    : 'Hello,';
  const lines = [
    greeting,
    '',
    `${requester} wants you to pay for their order (#${data.orderNumber}) on ${data.storeName}.`,
    `Amount to pay: ${data.amountFormatted}`,
  ];
  if (data.note?.trim()) {
    lines.push('', `Personal note: "${data.note.trim()}"`);
  }
  lines.push(
    '',
    'Open this secure link to choose Pay in Full or Pay in Installments:',
    data.payForMeLinkUrl
  );
  if (data.expiresAtLabel) {
    lines.push('', `This link expires on ${data.expiresAtLabel}.`);
  }
  return lines.join('\n');
}
