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
  const personal = brand.brandName.toLowerCase() === 'ogabassey';
  const previewText =
    'Santa’s Workshop runs December 13 to 25. What would you love to unwrap?';

  return buildCampaignOutput(
    {
      id: 'santa-2026-vip-warmup',
      scheduleWindow: 'Dec 11 to 13, 2026',
      targetSegment: 'Customers with a paid order in 2026',
      subject:
        name === 'there'
          ? 'What’s on your Christmas list?'
          : `Hi ${name}, what’s on your Christmas list?`,
      alternateSubject: `A Christmas invitation from ${brand.brandName}`,
      previewText,
    },
    {
      ...input,
      copyrightYear: input.copyrightYear ?? 2026,
      headerBadge: 'DEC 13 TO 25',
      title: 'Your invitation to Santa’s Workshop',
      previewText,
      eyebrow: '★ A CHRISTMAS INVITATION',
      eyebrowTone: 'rose',
      headline: `Hi ${name},`,
      subtitle: `${personal ? 'It’s Bassey from Ogabassey. ' : ''}Thank you for choosing ${brand.brandName} this year.`,
      bodyParagraphs: [
        'If you could unwrap one gadget this Christmas, what would it be? A new phone for yourself, or maybe a laptop for someone you’ve been meaning to surprise?',
        'Santa’s Workshop runs December 13 to 25. On December 25, you can tell Santa what you want and the price you have in mind.',
        'In the meantime, you can save towards it at your own pace with the Santa Savings Challenge. Every naira you put aside stays yours.',
        personal
          ? 'I’d love to hear what you picked. Just reply to this email.'
          : 'We’d love to hear what you picked. Just reply to this email.',
      ],
      stampTicket: {
        badgeLabel: 'DECEMBER LINEUP',
        codeLabel: 'OG / DEC-13',
        rows: [
          {
            label: 'Savings Challenge',
            value: '100% yours',
            valueColor: '#045736',
          },
          {
            label: "Santa's SuperQuiz",
            value: 'Free • No purchase (18+)',
            valueColor: '#045736',
          },
          {
            label: 'Santa’s Workshop',
            value: 'Dec 13 to 25',
            valueColor: '#D62027',
          },
        ],
      },
      stickerGridTitle: 'DECEMBER LINEUP',
      stickerCards: POST_BLACK_FRIDAY_STICKERS,
      highlights: [
        'Santa Savings Challenge • Your savings stay 100% yours',
        "Santa's SuperQuiz: free timed rounds, no purchase needed (18+)",
        'Santa’s Workshop (December 13 to 25) • 30% Cheer Plan',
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
    'Meet Ogabassey Santa. Santa’s Workshop runs December 13 to 25.';

  return buildCampaignOutput(
    {
      id: 'santa-2026-new-customer-intro',
      scheduleWindow: 'Dec 11–13, 2026 (Wave 1B & 2B Alternative introduction)',
      targetSegment: 'Customers with a paid order in 2026',
      subject: `${name}, meet our December Santa tradition (launches Sun Dec 13)`,
      alternateSubject:
        'Your invitation to Santa’s Workshop starts December 13',
      previewText,
    },
    {
      ...input,
      copyrightYear: input.copyrightYear ?? 2026,
      headerBadge: 'INVITE • DEC 13',
      title: 'Meet Ogabassey Santa • December 13 to 25',
      previewText,
      eyebrow: '★ NEW 2026 INVITE • SUN DEC 13',
      eyebrowTone: 'gold',
      headline: `Hi ${name}, welcome to ${brand.brandName}'s December tradition`,
      subtitle:
        'Meet Ogabassey Santa. 1.3M+ creator views across Ama Udofa (603K), Maraji (572K), Kagan (63.9K), Miss Techy (54K+) & Valor Reviews (41K+).',
      bodyParagraphs: [
        'With the Santa Savings Challenge, you can save at your pace. Every naira remains 100% yours.',
        "Plus play Santa's SuperQuiz free (no purchase needed, 18+) and tell Santa your wish on December 25.",
      ],
      stampTicket: {
        badgeLabel: 'NEW MEMBER PASS',
        codeLabel: 'OG / NEW-2026',
        rows: [
          {
            label: 'Workshop opens',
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
        'Free SuperQuiz (18+, no purchase) + Santa’s Workshop December 13 to 25',
      ],
      ctaLabel: 'Start Santa Savings Challenge',
      ctaUrl: savingsUrl,
      secondaryNote:
        'Every Naira saved stays 100% yours. SuperQuiz is free (18+).',
    }
  );
}
