import { sanitizeUrl } from '@/lib/sanitize-core';
import type { OrderConfirmationData } from './order-confirmation';
import {
  buildConfirmationBalanceTextIntro,
  buildProformaNextStepsText,
  buildProformaPaymentText,
  buildProformaTextIntro,
  isBalanceDueConfirmation,
  resolveProformaContext,
} from './order-confirmation-proforma';
import { buildOrderItemsText, formatEmailMoney } from './shared';

/**
 * Plain-text version of the order confirmation. Lives in its own
 * module so the HTML template stays within the 300-line modularity
 * limit; both renderers share the proforma/balance helpers above.
 */
export function generateOrderConfirmationText(
  data: OrderConfirmationData
): string {
  const isProforma = data.documentKind === 'proforma';
  const isPaymentRequest = data.documentKind === 'payment_request';
  const itemsText = buildOrderItemsText(data.items, data.currency);
  const proforma = resolveProformaContext(data);
  const payableNextSteps = buildProformaNextStepsText(data, proforma);
  const textBalanceDue = isBalanceDueConfirmation(data, proforma);
  const assuranceLine =
    typeof data.assuranceFee === 'number' && data.assuranceFee > 0
      ? `\nOgabassey Assurance (included): ${formatEmailMoney(data.assuranceFee, data.currency)}`
      : '';
  const showAssurance = Boolean(
    data.hasAssurance ||
      (typeof data.assuranceFee === 'number' && data.assuranceFee > 0)
  );
  const assuranceGuideText = showAssurance
    ? `\n\nOgabassey Assurance - How to Activate & Claim:\n1. After delivery, open Profile -> Ogabassey Assurance (or your order page) and tap Activate Protection.\n2. Confirm your date of birth, gender, IMEI/serial number, and a quick device photo.\n3. Complete the pre-loss check to unlock your certificate; tap Report Damage / File a Claim anytime in-app.\nManage Assurance: ${(data.assuranceHubUrl ? sanitizeUrl(data.assuranceHubUrl) : '') || `${sanitizeUrl(data.merchantUrl).replace(/\/$/, '')}/account/assurance`}`
    : '';

  return `
${isProforma ? 'Proforma Invoice' : isPaymentRequest ? 'Payment Request' : 'Order Confirmed!'}

Hi ${data.customerName},

${
  isProforma || isPaymentRequest
    ? buildProformaTextIntro(data.documentKind, proforma.hasAmountDue)
    : textBalanceDue
      ? buildConfirmationBalanceTextIntro(data, proforma)
      : 'Your order has been confirmed and will be shipped soon.'
}

Order Number: #${data.orderNumber}

Items Ordered:
${itemsText}

Subtotal: ${formatEmailMoney(data.subtotal, data.currency)}
Shipping: ${formatEmailMoney(data.shippingFee, data.currency)}${assuranceLine}
Total: ${formatEmailMoney(data.total, data.currency)}
${buildProformaPaymentText(data, proforma)}

Shipping Address:
${data.shippingAddress.address}
${data.shippingAddress.city}, ${data.shippingAddress.state}
Phone: ${data.shippingAddress.phone}${assuranceGuideText}

What's next?
${
  isProforma || isPaymentRequest || textBalanceDue
    ? payableNextSteps
    : "You'll receive a shipping confirmation email with tracking information once your order is on its way."
}

Visit Store: ${data.merchantUrl}

If you have any questions about your order, please contact ${data.merchantName} directly.

---
Powered by Baci - AI E-commerce Platform
  `.trim();
}
