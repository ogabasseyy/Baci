import {
  renderSantaEmailHtml,
  renderSantaEmailText,
  resolveBrandConfig,
  resolveGreetingName,
  type SantaBrandOptions,
} from './santa-2026-layout';
import { formatEmailMoney, getSafeHttpUrl } from './shared';

export interface SantaFollowUpEmail {
  id:
    | 'santa-wish-granted-followup'
    | 'santa-wish-denied-bnpl-followup'
    | 'santa-non-opener-resend';
  trigger: string;
  delayDescription: string;
  subject: string;
  previewText: string;
  html: string;
  text: string;
}

export interface SantaWishGrantedFollowUpInput extends SantaBrandOptions {
  customerName?: string | null;
  productName: string;
  approvedPrice: number;
  originalPrice?: number;
  checkoutUrl?: string;
  currency?: string;
}

export interface SantaWishDeniedBnplFollowUpInput extends SantaBrandOptions {
  customerName?: string | null;
  productName: string;
  sellingPrice: number;
  downPaymentPercent?: number;
  checkoutUrl?: string;
  currency?: string;
}

export interface SantaNonOpenerResendInput extends SantaBrandOptions {
  customerName?: string | null;
  freshSubject: string;
  campaignTitle: string;
  headline: string;
  summary: string;
  ctaLabel?: string;
  ctaUrl?: string;
}

export function generateSantaWishGrantedFollowUpEmail(
  input: SantaWishGrantedFollowUpInput
): SantaFollowUpEmail {
  const name = resolveGreetingName(input.customerName);
  const brand = resolveBrandConfig(input);
  const approvedFormatted = formatEmailMoney(
    input.approvedPrice,
    input.currency
  );
  const originalFormatted =
    typeof input.originalPrice === 'number' &&
    input.originalPrice > input.approvedPrice
      ? formatEmailMoney(input.originalPrice, input.currency)
      : null;
  const checkoutUrl =
    getSafeHttpUrl(input.checkoutUrl) ?? `${brand.storeUrl}/cart`;
  const previewText = `Santa approved ${input.productName} at ${approvedFormatted} — complete checkout while stock lasts.`;

  const layout = {
    ...input,
    copyrightYear: input.copyrightYear ?? 2026,
    title: `Santa Approved: ${input.productName}`,
    previewText,
    eyebrow: 'Santa Deal Reserved',
    headline: `${name}, Santa approved your ${input.productName} deal!`,
    bodyParagraphs: [
      `You requested ${input.productName} in Santa's Workshop and your special price of ${approvedFormatted}${originalFormatted ? ` (down from ${originalFormatted})` : ''} was approved.`,
      'Holiday stock moves quickly between Dec 22 and Dec 31 — complete your checkout before another shopper claims the unit.',
    ],
    highlights: [
      `Approved device: ${input.productName}`,
      `Your Santa price: ${approvedFormatted}`,
      'Valid through Dec 31, 2026 while inventory lasts',
    ],
    ctaLabel: 'Complete Your Order',
    ctaUrl: checkoutUrl,
  };

  return {
    id: 'santa-wish-granted-followup',
    trigger: 'Santa AI wish_granted without completed order',
    delayDescription: 'Send 2 hours after wish_granted (second nudge at 24h)',
    subject: `Santa approved ${approvedFormatted} for your ${input.productName}`,
    previewText,
    html: renderSantaEmailHtml(layout),
    text: renderSantaEmailText(layout),
  };
}

export function generateSantaWishDeniedBnplFollowUpEmail(
  input: SantaWishDeniedBnplFollowUpInput
): SantaFollowUpEmail {
  const name = resolveGreetingName(input.customerName);
  const brand = resolveBrandConfig(input);
  const percent = input.downPaymentPercent ?? 30;
  const downPayment = Math.round((input.sellingPrice * percent) / 100);
  const downPaymentFormatted = formatEmailMoney(downPayment, input.currency);
  const fullPriceFormatted = formatEmailMoney(
    input.sellingPrice,
    input.currency
  );
  const checkoutUrl = getSafeHttpUrl(input.checkoutUrl) ?? brand.santaUrl;
  const previewText = `Get ${input.productName} with ${percent}% down (${downPaymentFormatted}) on our Christmas Cheer plan.`;

  const layout = {
    ...input,
    copyrightYear: input.copyrightYear ?? 2026,
    title: `Christmas Cheer Plan for ${input.productName}`,
    previewText,
    eyebrow: 'Christmas Cheer Payment Plan',
    headline: `${name}, still thinking about ${input.productName}?`,
    bodyParagraphs: [
      `Santa couldn't drop ${input.productName} (${fullPriceFormatted}) all the way to your initial cash target — workshop costs are real!`,
      `Good news: with our Christmas Cheer payment option, you can start with about ${percent}% (${downPaymentFormatted}) and spread the balance monthly.`,
    ],
    highlights: [
      `Device: ${input.productName} (${fullPriceFormatted})`,
      `Estimated ${percent}% start: ${downPaymentFormatted}`,
      'Chat back with Santa or pick an installment partner at checkout',
    ],
    ctaLabel: 'Check Payment Plan Options',
    ctaUrl: checkoutUrl,
  };

  return {
    id: 'santa-wish-denied-bnpl-followup',
    trigger: 'Santa AI wish_denied due to budget gap',
    delayDescription: 'Send 4 hours after wish_denied if no order placed',
    subject: `${name}, get ${input.productName} for ${downPaymentFormatted} down`,
    previewText,
    html: renderSantaEmailHtml(layout),
    text: renderSantaEmailText(layout),
  };
}

export function generateSantaNonOpenerResendEmail(
  input: SantaNonOpenerResendInput
): SantaFollowUpEmail {
  const name = resolveGreetingName(input.customerName);
  const brand = resolveBrandConfig(input);
  const previewText = `${input.campaignTitle} — quick reminder from ${brand.brandName}.`;

  const layout = {
    ...input,
    copyrightYear: input.copyrightYear ?? 2026,
    title: input.campaignTitle,
    previewText,
    eyebrow: 'Quick Reminder',
    headline: input.headline,
    bodyParagraphs: [
      `Hi ${name}, in case yesterday's email got buried in a busy December inbox:`,
      input.summary,
    ],
    ctaLabel: input.ctaLabel ?? 'Visit Santa Workshop',
    ctaUrl: getSafeHttpUrl(input.ctaUrl) ?? brand.santaUrl,
  };

  return {
    id: 'santa-non-opener-resend',
    trigger: 'Engaged subscriber did not open primary Santa campaign',
    delayDescription:
      'Send 48 hours after primary broadcast to non-openers only',
    subject: input.freshSubject,
    previewText,
    html: renderSantaEmailHtml(layout),
    text: renderSantaEmailText(layout),
  };
}
