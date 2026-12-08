import {
  renderSantaEmailHtml,
  renderSantaEmailText,
  resolveBrandConfig,
  resolveGreetingName,
  type SantaBrandOptions,
  type SantaLayoutParams,
} from './santa-2026-layout';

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
  const name = resolveGreetingName(input.customerName);
  const brand = resolveBrandConfig(input);
  const previewText =
    'VIP early access to Ogabassey Santa Workshop before Dec 22.';

  return buildCampaignOutput(
    {
      id: 'santa-2026-vip-warmup',
      scheduleWindow: 'Dec 10–12, 2026',
      targetSegment: '2026 buyers and recently active subscribers (warm-up)',
      subject: `${name}, Santa is loading the sleigh — VIP early wishlist access`,
      alternateSubject:
        'Early access before Dec 22: tell Santa your 2026 gadget wish',
      previewText,
    },
    {
      ...input,
      copyrightYear: input.copyrightYear ?? 2026,
      title: 'Santa 2026 VIP Early Wishlist',
      previewText,
      eyebrow: 'VIP Early Access • Dec 22–31',
      headline: `Hi ${name}, Santa's Workshop is warming up early for you`,
      bodyParagraphs: [
        `Because you shopped or stayed active with ${brand.brandName} in 2026, you are first on the Nice List this December.`,
        'From December 22 to December 31, our Santa AI deal-maker returns — ready to grant custom discounts and flexible payment options on verified phones, laptops, tablets, and audio.',
        'Drop your wishlist early so you do not miss limited holiday stock when doors open on Dec 22.',
      ],
      highlights: [
        'Verified iPhones, Samsung flagships, MacBooks, PS5s, and AirPods',
        'Instant deal negotiation inside Santa Workshop on our site',
        'Flexible 30% downpayment Christmas Cheer plans on select gear',
      ],
      ctaLabel: 'Preview Santa Workshop',
      ctaUrl: brand.santaUrl,
      secondaryNote:
        'Tip: Tell Santa the exact gadget and your realistic December budget for the fastest approval.',
    }
  );
}

export function generateSanta2026CountdownEmail(
  input: SantaCampaignInput = {}
): SantaCampaignEmail {
  const name = resolveGreetingName(input.customerName);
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
      title: 'Santa 2026 Countdown',
      previewText,
      eyebrow: 'Santa Countdown • Starts Dec 22',
      headline: `${name}, get your gadget wish ready for Dec 22`,
      bodyParagraphs: [
        `Skip recording social videos this year — ${brand.brandName}'s Santa lives right on our storefront and answers in seconds.`,
        'Share the phone, laptop, or console on your list plus your budget. If the numbers work, Santa adds your negotiated deal straight to your cart.',
      ],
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
  const name = resolveGreetingName(input.customerName);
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
      title: 'Santa 2026 is Live',
      previewText,
      eyebrow: 'Live Now • Dec 22–31, 2026',
      headline: `Ho ho ho, ${name} — Santa is officially live!`,
      bodyParagraphs: [
        'The 2026 Santa Campaign has started. Tell Santa which verified gadget you want and how much you have budgeted — our workshop checks live inventory in real time.',
        'If your wish qualifies, your negotiated price goes straight into your cart so you can check out before anyone else grabs that unit.',
      ],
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
  const name = resolveGreetingName(input.customerName);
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
      title: 'Final 48 Hours — Santa 2026',
      previewText,
      eyebrow: 'Closing Soon • Ends Dec 31',
      headline: `${name}, only 48 hours left to claim a Santa deal`,
      bodyParagraphs: [
        'Santa packs up the sleigh at midnight on December 31, and any unredeemed holiday wish pricing expires with it.',
        'If you still have a phone, laptop, tablet, or gift on your list, talk to Santa now or complete checkout while remaining December inventory is available.',
      ],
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
  const name = resolveGreetingName(input.customerName);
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
      title: '2027 System Upgrade',
      previewText,
      eyebrow: 'Happy New Year • 2027',
      headline: `Welcome to 2027, ${name} — ready for a fresh upgrade?`,
      bodyParagraphs: [
        `Happy New Year from everyone at ${brand.brandName}! Thank you for making our 2026 Santa Campaign one to remember.`,
        'Whether you are upgrading your work laptop, trading up your smartphone, or putting holiday gift money toward something reliable for 2027, our catalog is stocked and ready.',
      ],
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
