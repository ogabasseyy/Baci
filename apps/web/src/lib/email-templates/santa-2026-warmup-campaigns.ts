import {
  buildCampaignOutput,
  NEW_CUSTOMER_SANTA_STICKERS,
  POST_BLACK_FRIDAY_STICKERS,
  type SantaCampaignEmail,
  type SantaCampaignInput,
} from './santa-2026-campaign-presets';
import { resolveBrandConfig, resolveGreetingName } from './santa-2026-layout';

export function generateSanta2026VipWarmupEmail(
  input: SantaCampaignInput = {}
): SantaCampaignEmail {
  const name = resolveGreetingName(input.customerName, input.useMergeFields);
  const brand = resolveBrandConfig(input);
  const baseUrl = brand.storeUrl.replace(/\/+$/, '');
  const savingsUrl = `${baseUrl}/santa-savings`;
  const quizUrl = `${baseUrl}/quiz`;
  const previewText =
    "We heard your feedback on Black Friday — our Santa Savings Challenge launches Sun Dec 13, plus free Santa's SuperQuiz & AI Workshop Dec 22.";

  return buildCampaignOutput(
    {
      id: 'santa-2026-vip-warmup',
      scheduleWindow: 'Dec 11–13, 2026 (Wave 1A & 2A Returning)',
      targetSegment: 'Returning Zoho & MailerLite repeat openers',
      subject: `${name}, we heard you on Black Friday — so we packed something bigger`,
      alternateSubject:
        'Black Friday moved too fast — Santa Savings Challenge launches Sunday Dec 13',
      previewText,
    },
    {
      ...input,
      copyrightYear: input.copyrightYear ?? 2026,
      headerBadge: 'LAUNCHES SUN DEC 13',
      title: 'Post-Black Friday — Santa Savings Challenge & SuperQuiz',
      previewText,
      eyebrow: '★ POST-BLACK FRIDAY DROP • DEC 2026',
      eyebrowTone: 'rose',
      headline: `Hi ${name}, Black Friday moved fast — so we built something bigger`,
      subtitle:
        "Black Friday deals came and went by very fast, and we heard your feedback on the limited deals — so we've put together something much bigger for December.",
      bodyParagraphs: [
        `Launching Sun, Dec 13: the ${brand.brandName} Santa Savings Challenge. Save toward your gadget ahead of our Dec 20 milestone — every Naira remains 100% yours.`,
        "Play Santa's SuperQuiz (free to enter, no purchase needed, 18+) for tech prizes, then shop Santa's AI Workshop Dec 22–31 with our 30% Cheer Plan.",
      ],
      stampTicket: {
        badgeLabel: 'DECEMBER LINEUP',
        codeLabel: 'OG / DEC-13',
        rows: [
          {
            label: 'Savings Challenge',
            value: 'Sun Dec 13 • 100% yours',
            valueColor: '#045736',
          },
          {
            label: "Santa's SuperQuiz",
            value: 'Free • No purchase (18+)',
            valueColor: '#045736',
          },
          {
            label: 'AI Workshop',
            value: 'Dec 22–31 • 30% Cheer Plan',
            valueColor: '#D62027',
          },
        ],
      },
      stickerGridTitle: 'DECEMBER LINEUP',
      stickerCards: POST_BLACK_FRIDAY_STICKERS,
      highlights: [
        'Santa Savings Challenge starts Sun Dec 13 — savings remain 100% yours',
        "Santa's SuperQuiz: free timed rounds, no purchase needed (18+)",
        "Santa's AI Workshop (Dec 22–31) + 30% Cheer Plan",
      ],
      ctaLabel: 'Join Santa Savings Challenge',
      ctaUrl: savingsUrl,
      secondaryNote: `Free to enter (18+, no purchase): SuperQuiz at ${quizUrl}.`,
    }
  );
}

export function generateSanta2026NewCustomerIntroEmail(
  input: SantaCampaignInput = {}
): SantaCampaignEmail {
  const name = resolveGreetingName(input.customerName, input.useMergeFields);
  const brand = resolveBrandConfig(input);
  const baseUrl = brand.storeUrl.replace(/\/+$/, '');
  const savingsUrl = `${baseUrl}/santa-savings`;
  const previewText =
    'Meet Ogabassey Santa (1.3M+ creator views) — Santa Savings Challenge launches Sun Dec 13, and every Naira stays 100% yours.';

  return buildCampaignOutput(
    {
      id: 'santa-2026-new-customer-intro',
      scheduleWindow: 'Dec 11–13, 2026 (Wave 1B & 2B New 2026)',
      targetSegment: 'New 2026 paid buyers & storefront shoppers',
      subject: `${name}, meet our December Santa tradition (launches Sun Dec 13)`,
      alternateSubject:
        'Why 1.3M+ people watched Ogabassey Santa — your invite starts Dec 13',
      previewText,
    },
    {
      ...input,
      copyrightYear: input.copyrightYear ?? 2026,
      headerBadge: 'INVITE • DEC 13',
      title: 'Meet Ogabassey Santa — Savings Challenge Launches Dec 13',
      previewText,
      eyebrow: '★ NEW 2026 INVITE • SUN DEC 13',
      eyebrowTone: 'gold',
      headline: `Hi ${name}, welcome to ${brand.brandName}'s December tradition`,
      subtitle:
        'Since you joined us this year, meet Ogabassey Santa — 1.3M+ creator views across Ama Udofa (603K), Maraji (572K), Kagan (63.9K), Miss Techy (54K+) & Valor Reviews (41K+).',
      bodyParagraphs: [
        'Sun, Dec 13 we launch the Santa Savings Challenge ahead of our Dec 20 milestone. Open your wallet and save at your pace — every Naira remains 100% yours.',
        "Plus play Santa's SuperQuiz free (no purchase needed, 18+) and negotiate deals in Santa's AI Workshop Dec 22–31.",
      ],
      stampTicket: {
        badgeLabel: 'NEW MEMBER PASS',
        codeLabel: 'OG / NEW-2026',
        rows: [
          {
            label: 'Challenge Launch',
            value: 'Sun, Dec 13, 2026',
            valueColor: '#D62027',
          },
          {
            label: 'Deposit Guarantee',
            value: 'Savings remain 100% yours',
            valueColor: '#045736',
          },
          {
            label: 'Creator Proof',
            value: '1.3M+ creator views',
            valueColor: '#045736',
          },
        ],
      },
      stickerGridTitle: 'HOW OGABASSEY SANTA WORKS',
      stickerCards: NEW_CUSTOMER_SANTA_STICKERS,
      highlights: [
        '1.3M+ views: Ama Udofa, Maraji, Kagan, Miss Techy & Valor Reviews',
        'Zero risk: your savings deposits remain 100% yours',
        'Free SuperQuiz (18+, no purchase) + Dec 22–31 AI Workshop',
      ],
      ctaLabel: 'Start Santa Savings Challenge',
      ctaUrl: savingsUrl,
      secondaryNote:
        'Every Naira saved stays 100% yours. SuperQuiz is free (18+).',
    }
  );
}
