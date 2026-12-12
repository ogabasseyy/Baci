import {
  renderSantaEmailHtml,
  renderSantaEmailText,
  resolveBrandConfig,
  resolveGreetingName,
  type SantaBrandOptions,
  type SantaLayoutParams,
} from './santa-2026-layout';
import type { SantaStampRow, SantaStickerCard } from './santa-2026-v2-blocks';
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

const TRUST_CARDS_GRANTED: SantaStickerCard[] = [
  {
    stampCode: 'ASSURANCE',
    title: 'Verified Warranty',
    description: 'Optional Ogabassey Assurance',
    icon: 'shield',
    bgColor: '#EEF2FF',
    codeColor: '#1E40AF',
  },
  {
    stampCode: 'CHEER PLAN',
    title: '30% Downpayment',
    description: 'Split the balance monthly',
    icon: 'bnpl',
    bgColor: '#ECFDF5',
    codeColor: '#045736',
  },
];

const TRUST_CARDS_BNPL: SantaStickerCard[] = [
  TRUST_CARDS_GRANTED[1],
  TRUST_CARDS_GRANTED[0],
];

export function generateSantaWishGrantedFollowUpEmail(
  input: SantaWishGrantedFollowUpInput
): SantaFollowUpEmail {
  const name = resolveGreetingName(input.customerName, input.useMergeFields);
  const brand = resolveBrandConfig(input);
  const approvedFormatted = formatEmailMoney(
    input.approvedPrice,
    input.currency
  );
  const hasSavings =
    typeof input.originalPrice === 'number' &&
    input.originalPrice > input.approvedPrice;
  const originalFormatted = hasSavings
    ? formatEmailMoney(input.originalPrice as number, input.currency)
    : null;
  const savingsFormatted = hasSavings
    ? formatEmailMoney(
        (input.originalPrice as number) - input.approvedPrice,
        input.currency
      )
    : null;
  const checkoutUrl =
    getSafeHttpUrl(input.checkoutUrl) ?? `${brand.storeUrl}/cart`;
  const previewText = `Santa approved ${input.productName} at ${approvedFormatted} — complete checkout while stock lasts.`;

  const voucherRows: SantaStampRow[] = [
    { label: 'Recipient', value: name },
    { label: 'Wished Device', value: input.productName },
    ...(originalFormatted
      ? [
          {
            label: 'Regular Price',
            value: originalFormatted,
            valueColor: '#78716C',
            strikethrough: true,
          },
        ]
      : []),
    {
      label: 'Approved Santa Price',
      value: approvedFormatted,
      valueColor: '#D62027',
      emphasize: true,
    },
    ...(savingsFormatted
      ? [
          {
            label: 'Your Savings',
            value: `Save ${savingsFormatted}`,
            valueColor: '#045736',
          },
        ]
      : []),
    { label: 'Valid Until', value: 'Dec 31, 2026 • 11:59 PM WAT' },
  ];

  const layout: SantaLayoutParams = {
    ...input,
    copyrightYear: input.copyrightYear ?? 2026,
    headerBadge: 'DEAL RESERVED • 2026',
    title: `Santa Approved: ${input.productName}`,
    previewText,
    eyebrow: 'WISH GRANTED VOUCHER',
    eyebrowTone: 'gold',
    headline: `${name}, Santa stamped your ${input.productName} deal!`,
    subtitle:
      'Your negotiated price is locked in your cart — check out with cash or our 30% Cheer Plan before stock moves.',
    bodyParagraphs: [
      `You requested ${input.productName} in Santa's Workshop and your special price of ${approvedFormatted}${originalFormatted ? ` (down from ${originalFormatted})` : ''} was approved.`,
    ],
    stampTicket: {
      badgeLabel: 'OFFICIAL WISH VOUCHER',
      badgeSubtext: 'Personalized via Santa AI',
      showApprovedSeal: true,
      rows: voucherRows,
    },
    stickerCards: TRUST_CARDS_GRANTED,
    highlights: [
      `Approved device: ${input.productName}`,
      `Your Santa price: ${approvedFormatted}`,
      'Valid through Dec 31, 2026 while inventory lasts',
    ],
    ctaLabel: 'Complete Your Order',
    ctaUrl: checkoutUrl,
    secondaryNote:
      'Holiday stock moves fast — reserved workshop deals are held while remaining December inventory lasts.',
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
  const name = resolveGreetingName(input.customerName, input.useMergeFields);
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

  const layout: SantaLayoutParams = {
    ...input,
    copyrightYear: input.copyrightYear ?? 2026,
    headerBadge: `${percent}% CHEER PLAN`,
    title: `Christmas Cheer Plan for ${input.productName}`,
    previewText,
    eyebrow: 'CHRISTMAS CHEER PAYMENT PLAN',
    eyebrowTone: 'emerald',
    headline: `${name}, still thinking about ${input.productName}?`,
    subtitle: `Start with about ${percent}% (${downPaymentFormatted}) and spread the remaining balance monthly.`,
    bodyParagraphs: [
      `Santa couldn't drop ${input.productName} (${fullPriceFormatted}) all the way to your initial cash target — workshop costs are real!`,
    ],
    stampTicket: {
      badgeLabel: 'CHEER PLAN BREAKDOWN',
      codeLabel: `${percent}% START`,
      rows: [
        { label: 'Device', value: input.productName },
        { label: 'Storefront Price', value: fullPriceFormatted },
        {
          label: `Estimated ${percent}% Start`,
          value: downPaymentFormatted,
          valueColor: '#045736',
          emphasize: true,
        },
        { label: 'Balance', value: 'Spread monthly at checkout' },
      ],
    },
    stickerCards: TRUST_CARDS_BNPL,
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
  const name = resolveGreetingName(input.customerName, input.useMergeFields);
  const brand = resolveBrandConfig(input);
  const previewText = `${input.campaignTitle} — quick reminder from ${brand.brandName}.`;

  const layout: SantaLayoutParams = {
    ...input,
    copyrightYear: input.copyrightYear ?? 2026,
    headerBadge: 'QUICK REMINDER',
    title: input.campaignTitle,
    previewText,
    eyebrow: 'QUICK REMINDER',
    eyebrowTone: 'rose',
    headline: input.headline,
    subtitle: `Hi ${name}, in case yesterday's email got buried in a busy December inbox:`,
    bodyParagraphs: [input.summary],
    stampTicket: {
      badgeLabel: 'SANTA WORKSHOP RECAP',
      codeLabel: 'OG / REMINDER',
      rows: [
        { label: 'Recipient', value: name },
        { label: 'Campaign', value: input.campaignTitle },
        {
          label: 'Availability',
          value: 'Dec 22 – Dec 31, 2026 while stock lasts',
          valueColor: '#D62027',
        },
      ],
    },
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
