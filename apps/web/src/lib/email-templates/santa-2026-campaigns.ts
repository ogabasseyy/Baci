import {
  buildCampaignOutput,
  SANTA_WORKSHOP_STICKERS,
  type SantaCampaignEmail,
  type SantaCampaignInput,
  UPGRADE_TRUST_STICKERS,
} from './santa-2026-campaign-presets';
import { resolveBrandConfig, resolveGreetingName } from './santa-2026-layout';
import {
  generateSanta2026NewCustomerIntroEmail,
  generateSanta2026VipWarmupEmail,
} from './santa-2026-warmup-campaigns';

export {
  generateSanta2026NewCustomerIntroEmail,
  generateSanta2026VipWarmupEmail,
  type SantaCampaignEmail,
  type SantaCampaignInput,
};

export function generateSanta2026CountdownEmail(
  input: SantaCampaignInput = {}
): SantaCampaignEmail {
  const name = resolveGreetingName(input.customerName, input.useMergeFields);
  const brand = resolveBrandConfig(input);
  const previewText =
    'Phones, MacBooks, gaming & flexible 30% Christmas Cheer plans open Dec 13.';

  return buildCampaignOutput(
    {
      id: 'santa-2026-countdown',
      scheduleWindow: 'Dec 11–12, 2026',
      targetSegment: 'Active 90-day engaged subscribers & cart visitors',
      subject: `${name}, here’s how Santa’s Workshop works`,
      alternateSubject: 'Countdown to Dec 13: name your gadget & budget',
      previewText,
    },
    {
      ...input,
      copyrightYear: input.copyrightYear ?? 2026,
      headerBadge: 'OPENS DEC 13',
      title: 'Santa 2026 Countdown',
      previewText,
      eyebrow: 'SANTA COUNTDOWN • STARTS DEC 13',
      eyebrowTone: 'gold',
      headline: `${name}, get your gadget wish ready for Dec 13`,
      subtitle: `Skip recording social videos this year. ${brand.brandName}'s Santa lives right on our storefront and answers in seconds.`,
      bodyParagraphs: [
        'Share the phone, laptop, or console on your list plus your budget. If the numbers work, Santa adds your negotiated deal straight to your cart.',
      ],
      stampTicket: {
        badgeLabel: 'COUNTDOWN STAMP',
        codeLabel: 'DEC 13',
        rows: [
          { label: 'Subscriber', value: name },
          {
            label: 'Doors Open',
            value: 'Dec 13, 2026',
            valueColor: '#D62027',
          },
          {
            label: 'Checkout Speed',
            value: 'Instant Cart Lock',
            valueColor: '#045736',
          },
        ],
      },
      stickerGridTitle: 'SANTA WORKSHOP CATEGORIES',
      stickerCards: SANTA_WORKSHOP_STICKERS,
      highlights: [
        'Flagship phones & accessories ready for Lagos and nationwide delivery',
        'Work & school laptops, MacBook Air, HP, Dell, and iPads',
        '30% Christmas Cheer pay-monthly option if your budget is tight',
      ],
      ctaLabel: 'Explore Holiday Catalog',
      ctaUrl: brand.storeUrl,
      secondaryNote:
        'Main Santa event runs December 13 through December 25, 2026 while stock lasts.',
    }
  );
}

export function generateSanta2026LaunchEmail(
  input: SantaCampaignInput = {}
): SantaCampaignEmail {
  const name = resolveGreetingName(input.customerName, input.useMergeFields);
  const brand = resolveBrandConfig(input);
  const previewText =
    'Santa is LIVE Dec 13 to 25. Get your wish ready for December 25.';

  return buildCampaignOutput(
    {
      id: 'santa-2026-launch',
      scheduleWindow: 'Dec 13, 2026',
      targetSegment: 'Full cleaned active subscriber list',
      subject: `Santa is LIVE at ${brand.brandName}, get your wish ready`,
      alternateSubject: `${name}, Santa's Workshop is open (Dec 13 to 25)`,
      previewText,
    },
    {
      ...input,
      copyrightYear: input.copyrightYear ?? 2026,
      headerBadge: 'LIVE NOW • 2026',
      title: 'Santa 2026 is Live',
      previewText,
      eyebrow: 'LIVE NOW • DEC 13 TO 25, 2026',
      eyebrowTone: 'emerald',
      headline: `Ho ho ho, ${name}, Santa is officially live!`,
      subtitle:
        'On December 25, tell Santa which gadget you want and what you’d like to pay.',
      bodyParagraphs: [
        'If your wish qualifies, your negotiated price goes straight into your cart so you can check out before anyone else grabs that unit.',
      ],
      stampTicket: {
        badgeLabel: 'WORKSHOP LIVE TICKET',
        codeLabel: 'OPEN NOW',
        rows: [
          { label: 'Wish Maker', value: name },
          {
            label: 'Campaign Window',
            value: 'Dec 13 – Dec 25, 2026',
            valueColor: '#045736',
          },
          {
            label: 'Deal Allocation',
            value: 'While December stock lasts',
            valueColor: '#D62027',
          },
        ],
      },
      stickerGridTitle: 'INSIDE THE WORKSHOP TODAY',
      stickerCards: SANTA_WORKSHOP_STICKERS,
      highlights: [
        'Open today through December 25, 2026',
        'Instant cart checkout for approved Santa deals',
        'Save your email inside Santa chat to get deal reminders if stock runs low',
      ],
      ctaLabel: 'Visit Santa’s Workshop',
      ctaUrl: brand.santaUrl,
      secondaryNote:
        'High-demand iPhones and MacBooks move fastest during Launch Week.',
    }
  );
}

export function generateSanta2026FinalHoursEmail(
  input: SantaCampaignInput = {}
): SantaCampaignEmail {
  const name = resolveGreetingName(input.customerName, input.useMergeFields);
  const brand = resolveBrandConfig(input);
  const previewText =
    'Final 48 hours of Santa 2026 before the sleigh leaves on Dec 25.';

  return buildCampaignOutput(
    {
      id: 'santa-2026-final-hours',
      scheduleWindow: 'Dec 24–25, 2026',
      targetSegment: 'Cleaned subscribers + unredeemed Santa chatters',
      subject: `Final 48 hours, ${name}: Santa leaves Dec 25`,
      alternateSubject: 'Last chance for 2026 Santa gadget deals',
      previewText,
    },
    {
      ...input,
      copyrightYear: input.copyrightYear ?? 2026,
      headerBadge: 'FINAL 48 HOURS',
      title: 'Final 48 Hours, Santa 2026',
      previewText,
      eyebrow: 'CLOSING SOON • ENDS DEC 25',
      eyebrowTone: 'rose',
      headline: `${name}, Santa’s Workshop closes December 25`,
      subtitle:
        'Santa packs up the sleigh at 11:59 PM WAT on December 25, and any unredeemed holiday wish pricing expires with it.',
      bodyParagraphs: [
        'If you still have a phone, laptop, tablet, or gift on your list, talk to Santa now or complete checkout while remaining December inventory is available.',
      ],
      stampTicket: {
        badgeLabel: 'FINAL SLEIGH STAMP',
        codeLabel: 'LAST CALL',
        rows: [
          { label: 'Pass Holder', value: name },
          {
            label: 'Workshop Closes',
            value: 'Dec 25, 2026 • 11:59 PM WAT',
            valueColor: '#D62027',
          },
          {
            label: 'Payment Flexibility',
            value: '30% Downpayment Available',
            valueColor: '#045736',
          },
        ],
      },
      stickerCards: UPGRADE_TRUST_STICKERS,
      highlights: [
        'Final window closes December 25, 2026 at 11:59 PM WAT',
        'Ask Santa about the 30% downpayment plan if you want to lock a device now',
      ],
      ctaLabel: 'Claim Your Final Deal',
      ctaUrl: brand.santaUrl,
    }
  );
}

export function generateSanta2026NewYear2027Email(
  input: SantaCampaignInput = {}
): SantaCampaignEmail {
  const name = resolveGreetingName(input.customerName, input.useMergeFields);
  const brand = resolveBrandConfig(input);
  const previewText = `Happy New Year! Start 2027 with a verified device upgrade from ${brand.brandName}.`;

  return buildCampaignOutput(
    {
      id: 'santa-2026-new-year-2027',
      scheduleWindow: 'Jan 1, 2027',
      targetSegment: 'Cleaned subscribers & December gift recipients',
      subject: `${name}, 2027: Your System Upgrade is Ready`,
      alternateSubject: 'Happy 2027! Upgrade your work & daily tech',
      previewText,
    },
    {
      ...input,
      copyrightYear: input.copyrightYear ?? 2027,
      headerBadge: 'UPGRADE • 2027',
      title: '2027 System Upgrade',
      previewText,
      eyebrow: 'HAPPY NEW YEAR • 2027',
      eyebrowTone: 'gold',
      headline: `Welcome to 2027, ${name}, ready for a fresh upgrade?`,
      subtitle: `Happy New Year from everyone at ${brand.brandName}! Thank you for making our 2026 Santa Campaign one to remember.`,
      bodyParagraphs: [
        'Whether you are upgrading your work laptop, trading up your smartphone, or putting holiday gift money toward something reliable for 2027, our catalog is stocked and ready.',
      ],
      stampTicket: {
        badgeLabel: '2027 SYSTEM UPGRADE PASS',
        codeLabel: 'OG / 2027',
        rows: [
          { label: 'Member', value: name },
          {
            label: 'Storefront Status',
            value: '2027 Stock Ready',
            valueColor: '#045736',
          },
          {
            label: 'Split Plan',
            value: 'Flexible Monthly Installments',
            valueColor: '#D62027',
          },
        ],
      },
      stickerCards: UPGRADE_TRUST_STICKERS,
      highlights: [
        'Verified devices with warranty & optional Ogabassey Assurance protection',
        'Flexible installment plans to keep January cash flow comfortable',
      ],
      ctaLabel: 'Shop 2027 Upgrades',
      ctaUrl: brand.storeUrl,
    }
  );
}

export const SANTA_2026_CAMPAIGN_TEMPLATES = [
  generateSanta2026VipWarmupEmail,
  generateSanta2026NewCustomerIntroEmail,
  generateSanta2026CountdownEmail,
  generateSanta2026LaunchEmail,
  generateSanta2026FinalHoursEmail,
  generateSanta2026NewYear2027Email,
] as const;
