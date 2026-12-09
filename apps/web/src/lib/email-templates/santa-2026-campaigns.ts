import {
  renderSantaEmailHtml,
  renderSantaEmailText,
  resolveBrandConfig,
  resolveGreetingName,
  type SantaBrandOptions,
  type SantaLayoutParams,
} from './santa-2026-layout';
import type { SantaStickerCard } from './santa-2026-v2-blocks';

export interface SantaCampaignInput extends SantaBrandOptions {
  customerName?: string | null;
}

export interface SantaCampaignEmail {
  id:
    | 'santa-2026-vip-warmup'
    | 'santa-2026-countdown'
    | 'santa-2026-launch'
    | 'santa-2026-final-hours'
    | 'santa-2026-new-year-2027';
  scheduleWindow: string;
  targetSegment: string;
  subject: string;
  alternateSubject: string;
  previewText: string;
  html: string;
  text: string;
}

const SANTA_WORKSHOP_STICKERS: SantaStickerCard[] = [
  {
    stampCode: 'STAMP 01',
    title: 'Flagship Phones',
    description: 'Verified iPhones & Samsung deals',
    icon: 'phone',
    bgColor: '#FFF1F2',
    codeColor: '#D62027',
  },
  {
    stampCode: 'STAMP 02',
    title: 'Work Laptops',
    description: 'MacBooks, Dell & iPads',
    icon: 'laptop',
    bgColor: '#ECFDF5',
    codeColor: '#045736',
  },
  {
    stampCode: 'STAMP 03',
    title: 'AI Deal Maker',
    description: 'Instant cart price locks',
    icon: 'sparkle',
    bgColor: '#FEF9C3',
    codeColor: '#9A3412',
  },
  {
    stampCode: 'STAMP 04',
    title: '30% Cheer Plan',
    description: 'Spread balance monthly',
    icon: 'bnpl',
    bgColor: '#E0F2FE',
    codeColor: '#0369A1',
  },
];

const POST_BLACK_FRIDAY_STICKERS: SantaStickerCard[] = [
  {
    stampCode: 'STAMP 01',
    title: "Santa's SuperQuiz",
    description: 'Free timed rounds (18+)',
    icon: 'sparkle',
    bgColor: '#FEF9C3',
    codeColor: '#9A3412',
  },
  {
    stampCode: 'STAMP 02',
    title: 'Real Tech Prizes',
    description: 'Top leaderboard winners',
    icon: 'phone',
    bgColor: '#FFF1F2',
    codeColor: '#D62027',
  },
  {
    stampCode: 'STAMP 03',
    title: 'AI Deal Maker',
    description: 'Name your wish Dec 22–31',
    icon: 'laptop',
    bgColor: '#ECFDF5',
    codeColor: '#045736',
  },
  {
    stampCode: 'STAMP 04',
    title: '30% Cheer Plan',
    description: 'Spread balance monthly',
    icon: 'bnpl',
    bgColor: '#E0F2FE',
    codeColor: '#0369A1',
  },
];

const UPGRADE_TRUST_STICKERS: SantaStickerCard[] = [
  {
    stampCode: 'STAMP 01',
    title: 'Verified Warranty',
    description: 'Optional Ogabassey Assurance',
    icon: 'shield',
    bgColor: '#EEF2FF',
    codeColor: '#1E40AF',
  },
  {
    stampCode: 'STAMP 02',
    title: '30% Cheer Plan',
    description: 'Spread January payments monthly',
    icon: 'bnpl',
    bgColor: '#ECFDF5',
    codeColor: '#045736',
  },
];

function buildCampaignOutput(
  meta: Omit<SantaCampaignEmail, 'html' | 'text'>,
  layout: SantaLayoutParams
): SantaCampaignEmail {
  return {
    ...meta,
    html: renderSantaEmailHtml(layout),
    text: renderSantaEmailText(layout),
  };
}

export function generateSanta2026VipWarmupEmail(
  input: SantaCampaignInput = {}
): SantaCampaignEmail {
  const name = resolveGreetingName(input.customerName, input.useMergeFields);
  const brand = resolveBrandConfig(input);
  const quizUrl = `${brand.storeUrl.replace(/\/+$/, '')}/quiz`;
  const previewText =
    "We heard your feedback on the limited Black Friday deals — play Santa's SuperQuiz free, plus Santa's AI Workshop opens Dec 22.";

  return buildCampaignOutput(
    {
      id: 'santa-2026-vip-warmup',
      scheduleWindow: 'Dec 10–12, 2026',
      targetSegment: '2026 buyers and recently active subscribers (warm-up)',
      subject: `${name}, we heard you on Black Friday — so we packed something bigger`,
      alternateSubject:
        "Black Friday moved too fast — Santa's SuperQuiz + Workshop are next",
      previewText,
    },
    {
      ...input,
      copyrightYear: input.copyrightYear ?? 2026,
      headerBadge: 'DECEMBER DROP • 2026',
      title: "Post-Black Friday — Santa's SuperQuiz & Workshop",
      previewText,
      eyebrow: '★ POST-BLACK FRIDAY DROP • DEC 2026',
      eyebrowTone: 'rose',
      headline: `Hi ${name}, Black Friday moved fast — so we built something bigger`,
      subtitle:
        "Black Friday deals came and went by very fast, and we heard your feedback on the limited deals — so we've put together something much bigger for December.",
      bodyParagraphs: [
        `First up: Santa's SuperQuiz on ${brand.brandName} web & app — live timed rounds to win real tech prizes. Free to enter, no purchase or loyalty points needed (18+).`,
        "Then Dec 22–31, Santa's AI Workshop opens: tell Santa the phone or laptop you want, negotiate your price live, and pay cash or use our 30% Cheer Plan.",
      ],
      stampTicket: {
        badgeLabel: 'YOUR DECEMBER LINEUP',
        codeLabel: 'OG / DEC-2026',
        rows: [
          { label: 'Nice List Member', value: name },
          {
            label: "Santa's SuperQuiz",
            value: 'Free entry • No purchase needed (18+)',
            valueColor: '#045736',
          },
          {
            label: "Santa's AI Workshop",
            value: 'Dec 22 – Dec 31 • 30% Cheer Plan',
            valueColor: '#D62027',
          },
        ],
      },
      stickerGridTitle: 'WHAT WE PACKED FOR DECEMBER',
      stickerCards: POST_BLACK_FRIDAY_STICKERS,
      highlights: [
        "Santa's SuperQuiz: free timed rounds on web & app — no purchase needed (18+)",
        "Santa's AI Workshop (Dec 22–31): negotiate deals on verified iPhones, Samsungs & MacBooks",
        'Flexible 30% downpayment Christmas Cheer Plan on select gadgets',
      ],
      ctaLabel: "Check Out Santa's SuperQuiz",
      ctaUrl: quizUrl,
      secondaryNote:
        'Free to enter (18+, no purchase needed). Sign in on ogabassey.com/quiz or the app before the next round opens.',
    }
  );
}

export function generateSanta2026CountdownEmail(
  input: SantaCampaignInput = {}
): SantaCampaignEmail {
  const name = resolveGreetingName(input.customerName, input.useMergeFields);
  const brand = resolveBrandConfig(input);
  const previewText =
    'Phones, MacBooks, gaming & flexible 30% Christmas Cheer plans open Dec 22.';

  return buildCampaignOutput(
    {
      id: 'santa-2026-countdown',
      scheduleWindow: 'Dec 16–18, 2026',
      targetSegment: 'Active 90-day engaged subscribers & cart visitors',
      subject: `${name}, 4 days to go: how Santa 2026 deals work`,
      alternateSubject: 'Countdown to Dec 22: name your gadget & budget',
      previewText,
    },
    {
      ...input,
      copyrightYear: input.copyrightYear ?? 2026,
      headerBadge: '4 DAYS TO GO',
      title: 'Santa 2026 Countdown',
      previewText,
      eyebrow: 'SANTA COUNTDOWN • STARTS DEC 22',
      eyebrowTone: 'gold',
      headline: `${name}, get your gadget wish ready for Dec 22`,
      subtitle: `Skip recording social videos this year — ${brand.brandName}'s Santa lives right on our storefront and answers in seconds.`,
      bodyParagraphs: [
        'Share the phone, laptop, or console on your list plus your budget. If the numbers work, Santa adds your negotiated deal straight to your cart.',
      ],
      stampTicket: {
        badgeLabel: 'COUNTDOWN STAMP',
        codeLabel: 'T-MINUS 4 DAYS',
        rows: [
          { label: 'Subscriber', value: name },
          {
            label: 'Doors Open',
            value: 'Dec 22, 2026',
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
        'Work & school laptops — MacBook Air, HP, Dell, and iPads',
        '30% Christmas Cheer pay-monthly option if your budget is tight',
      ],
      ctaLabel: 'Explore Holiday Catalog',
      ctaUrl: brand.storeUrl,
      secondaryNote:
        'Main Santa event runs December 22 through December 31, 2026 while stock lasts.',
    }
  );
}

export function generateSanta2026LaunchEmail(
  input: SantaCampaignInput = {}
): SantaCampaignEmail {
  const name = resolveGreetingName(input.customerName, input.useMergeFields);
  const brand = resolveBrandConfig(input);
  const previewText =
    'Santa is LIVE Dec 22–31. Chat with Santa and lock in your deal today.';

  return buildCampaignOutput(
    {
      id: 'santa-2026-launch',
      scheduleWindow: 'Dec 22, 2026',
      targetSegment: 'Full cleaned active subscriber list',
      subject: `Santa is LIVE at ${brand.brandName} — make your wish today`,
      alternateSubject: `${name}, Santa's Workshop is open (Dec 22–31)`,
      previewText,
    },
    {
      ...input,
      copyrightYear: input.copyrightYear ?? 2026,
      headerBadge: 'LIVE NOW • 2026',
      title: 'Santa 2026 is Live',
      previewText,
      eyebrow: 'LIVE NOW • DEC 22–31, 2026',
      eyebrowTone: 'emerald',
      headline: `Ho ho ho, ${name} — Santa is officially live!`,
      subtitle:
        'Tell Santa which verified gadget you want and how much you have budgeted — our workshop checks live inventory in real time.',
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
            value: 'Dec 22 – Dec 31, 2026',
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
        'Open today through December 31, 2026',
        'Instant cart checkout for approved Santa deals',
        'Save your email inside Santa chat to get deal reminders if stock runs low',
      ],
      ctaLabel: 'Chat with Santa Now',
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
    'Final 48 hours of Santa 2026 before the sleigh leaves on Dec 31.';

  return buildCampaignOutput(
    {
      id: 'santa-2026-final-hours',
      scheduleWindow: 'Dec 29–30, 2026',
      targetSegment: 'Cleaned subscribers + unredeemed Santa chatters',
      subject: `Final 48 hours, ${name}: Santa leaves Dec 31`,
      alternateSubject: 'Last chance for 2026 Santa gadget deals',
      previewText,
    },
    {
      ...input,
      copyrightYear: input.copyrightYear ?? 2026,
      headerBadge: 'FINAL 48 HOURS',
      title: 'Final 48 Hours — Santa 2026',
      previewText,
      eyebrow: 'CLOSING SOON • ENDS DEC 31',
      eyebrowTone: 'rose',
      headline: `${name}, only 48 hours left to claim a Santa deal`,
      subtitle:
        'Santa packs up the sleigh at midnight on December 31, and any unredeemed holiday wish pricing expires with it.',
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
            value: 'Dec 31, 2026 • 11:59 PM WAT',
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
        'Final window closes December 31, 2026 at 11:59 PM WAT',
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
  const previewText =
    'Happy New Year! Start 2027 with a verified device upgrade from Ogabassey.';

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
      headline: `Welcome to 2027, ${name} — ready for a fresh upgrade?`,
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
  generateSanta2026CountdownEmail,
  generateSanta2026LaunchEmail,
  generateSanta2026FinalHoursEmail,
  generateSanta2026NewYear2027Email,
] as const;
